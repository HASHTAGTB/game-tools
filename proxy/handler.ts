/** The git + Git LFS proxy for game-tools: github.com's git and LFS endpoints don't answer web pages (no CORS), so the
 *  browser sends them here as <proxy>/<host>/<path> and this passes them on and adds the CORS headers.
 *
 *  Only passes on what syncing the game repo needs: git and LFS of REPO on github.com, and the LFS storage GitHub
 *  hands out links to. Runs as a Cloudflare Worker (worker.ts) and inside the Vite server (server/gitProxy.ts). */

const REPO = "HASHTAGTB/game";

/** Where requests may go. github.com: only the repo's git and LFS URLs. The others are where GitHub keeps LFS files
 *  (the batch API answers with signed links to them). */
function allowed(url: URL) {
  if (url.protocol !== "https:") return false;
  const h = url.hostname;
  if (h === "github.com") {
    const p = url.pathname;
    return (
      p.startsWith(`/${REPO}.git/`) ||
      p.startsWith(`/${REPO}/info/lfs/`) ||
      p.startsWith(`/${REPO}.git?`)
    );
  }
  return (
    h.endsWith(".githubusercontent.com") ||
    h === "lfs.github.com" ||
    h.endsWith(".lfs.github.com") ||
    h.endsWith(".s3.amazonaws.com") ||
    /^s3[.-]([a-z0-9-]+\.)?amazonaws\.com$/.test(h)
  );
}

/** Headers of the browser's request that GitHub must not see (or that Cloudflare sets itself). */
const DROP =
  /^(host|origin|referer|cookie|connection|content-length|accept-encoding|cf-.*|x-forwarded-.*|x-real-ip|sec-.*)$/i;

/** The GitHub App the app signs in with (its id is public, the secret stays here). */
export type OAuthApp = { clientId: string; clientSecret: string };

/** `origins`: the sites allowed to use the proxy (null: any, for the local Vite server). `app`: the GitHub App for
 *  "Sign in with GitHub" (null: not set up, only pasted tokens work). */
export async function handle(
  req: Request,
  origins: string[] | null,
  app: OAuthApp | null = null,
): Promise<Response> {
  const origin = req.headers.get("Origin");
  const ok = !origins || (origin !== null && origins.includes(origin));
  if (!ok) return new Response("This site may not use the proxy.", { status: 403 });
  const cors = corsHeaders(req, origin);
  if (req.method === "OPTIONS") return new Response(null, { status: 204, headers: cors });

  const self = new URL(req.url);
  // "/<prefix>/github.com/HASHTAGTB/game.git/info/refs" → "https://github.com/HASHTAGTB/game.git/info/refs"
  const rest = self.pathname.replace(/^\/(git-proxy\/)?/, "");
  if (rest === "oauth" || rest.startsWith("oauth/")) return oauth(req, rest, app, cors);
  const target = parseUrl(`https://${rest}${self.search}`);
  if (!target) return new Response("Bad URL.", { status: 400, headers: cors });
  if (!allowed(target))
    return new Response(`Not allowed: ${target.host}${target.pathname}`, {
      status: 403,
      headers: cors,
    });
  return passOn(req, target, cors);
}

function parseUrl(s: string) {
  try {
    return new URL(s);
  } catch {
    return null;
  }
}

/** The CORS headers for an allowed site (none without an Origin). */
function corsHeaders(req: Request, origin: string | null): Record<string, string> {
  if (!origin) return {};
  return {
    "Access-Control-Allow-Origin": origin,
    "Access-Control-Allow-Methods": "GET, POST, PUT, OPTIONS",
    "Access-Control-Allow-Headers": req.headers.get("Access-Control-Request-Headers") ?? "*",
    "Access-Control-Expose-Headers": "*",
    "Access-Control-Max-Age": "86400",
    Vary: "Origin",
  };
}

/** Cloudflare's stream that sends exactly `length` bytes with a Content-Length (not in Node). */
type FixedLength = new (length: number) => TransformStream<Uint8Array, Uint8Array>;
const FixedLengthStream = (globalThis as { FixedLengthStream?: FixedLength }).FixedLengthStream;

/** The body to pass on. A PUT is an LFS file going to storage, which wants its length up front: S3 refuses a chunked
 *  upload, and a plain stream goes out chunked (the browser's Content-Length isn't passed on, see DROP). On the
 *  Worker it streams through a FixedLengthStream of the browser's length, so a big file never sits in the Worker's
 *  128 MB of memory; in Node (the Vite server) it's read whole, which sends its length. Git's own POSTs stream. */
async function bodyOf(req: Request): Promise<BodyInit | null | undefined> {
  if (req.method === "GET" || req.method === "HEAD") return undefined;
  if (req.method !== "PUT" || !req.body) return req.body;
  const length = Number(req.headers.get("content-length") ?? NaN);
  if (!FixedLengthStream || !Number.isSafeInteger(length) || length < 0) return req.arrayBuffer();
  const { readable, writable } = new FixedLengthStream(length);
  void req.body.pipeTo(writable).catch(() => {});
  return readable;
}

/** The request as GitHub gets it, and its answer as the browser gets it. */
async function passOn(req: Request, target: URL, cors: Record<string, string>) {
  const headers = new Headers();
  req.headers.forEach((v, k) => {
    if (!DROP.test(k)) headers.set(k, v);
  });
  // GitHub answers git requests only from git clients, and its LFS endpoints only from git-lfs: a `git/…` agent gets
  // a 403 there
  if (target.hostname === "github.com")
    headers.set(
      "User-Agent",
      target.pathname.includes("/info/lfs/")
        ? "git-lfs/3.5.1 (game-tools proxy)"
        : "git/2.47.0 (game-tools proxy)",
    );

  const res = await fetch(target, {
    method: req.method,
    headers,
    redirect: "follow",
    body: await bodyOf(req),
    // Node's fetch wants this for a streamed body; Cloudflare ignores it
    ...({ duplex: "half" } as object),
  });
  const out = new Headers(res.headers);
  for (const [k, v] of Object.entries(cors)) out.set(k, v);
  // the body is passed on as it came (fetch already undid any compression)
  out.delete("content-encoding");
  out.delete("content-length");
  // GitHub's 401 says "WWW-Authenticate: Basic", which makes the browser open its own password box (GitHub takes no
  // passwords anyway). The app handles a 401 itself.
  out.delete("www-authenticate");
  return new Response(res.body, { status: res.status, statusText: res.statusText, headers: out });
}

// ---------------------------------------------------------------- signing in with GitHub

/** What to ask GitHub's token endpoint for: a token for a code (`oauth/token`) or a new one (`oauth/refresh`). */
function grantOf(
  rest: string,
  body: Record<string, unknown>,
): { params: Record<string, string> } | { error: string; status: number } {
  const str = (k: string) => (typeof body[k] === "string" ? body[k] : "");
  if (rest === "oauth/token") {
    if (!str("code")) return { error: "No code.", status: 400 };
    const params: Record<string, string> = { code: str("code"), redirect_uri: str("redirectUri") };
    if (str("verifier")) params.code_verifier = str("verifier");
    return { params };
  }
  if (rest === "oauth/refresh") {
    if (!str("refresh")) return { error: "No refresh token.", status: 400 };
    return { params: { grant_type: "refresh_token", refresh_token: str("refresh") } };
  }
  return { error: "Unknown.", status: 404 };
}

/** GitHub's reason, as it words it. */
function githubError(out: Record<string, unknown>, status: number) {
  if (typeof out.error_description === "string") return out.error_description;
  return typeof out.error === "string" ? out.error : `GitHub said ${status}.`;
}

/** "Sign in with GitHub" (a GitHub App, the web redirect flow). The browser sends people to GitHub's own sign-in page
 *  and gets a one-time code back; turning that code into a token needs the App's secret, and GitHub's token endpoint
 *  doesn't answer web pages anyway, so that one step happens here:
 *
 *    GET  oauth          → { clientId } (null: not set up)
 *    POST oauth/token    { code, redirectUri, verifier } → { token, refresh, expiresIn, refreshExpiresIn }
 *    POST oauth/refresh  { refresh }                    → the same, for a new token (they last 8 hours)
 *
 *  Nothing is kept here. */
async function oauth(
  req: Request,
  rest: string,
  app: OAuthApp | null,
  cors: Record<string, string>,
): Promise<Response> {
  const json = (data: unknown, status = 200) =>
    new Response(JSON.stringify(data), {
      status,
      headers: { ...cors, "Content-Type": "application/json", "Cache-Control": "no-store" },
    });
  if (rest === "oauth" && req.method === "GET") return json({ clientId: app?.clientId ?? null });
  if (!app)
    return json({ error: "Sign in with GitHub isn't set up on the proxy (proxy/README.md)." }, 501);
  if (req.method !== "POST") return json({ error: "POST only." }, 405);
  const body = (await req.json().catch(() => ({}))) as Record<string, unknown>;
  const grant = grantOf(rest, body);
  if ("error" in grant) return json({ error: grant.error }, grant.status);

  const res = await fetch("https://github.com/login/oauth/access_token", {
    method: "POST",
    headers: {
      Accept: "application/json",
      "Content-Type": "application/x-www-form-urlencoded",
      "User-Agent": "game-tools proxy",
    },
    body: new URLSearchParams({
      client_id: app.clientId,
      client_secret: app.clientSecret,
      ...grant.params,
    }),
  });
  // GitHub answers mistakes with 200 and an `error` field
  const out = (await res.json().catch(() => ({}))) as Record<string, unknown>;
  if (res.status === 404)
    return json(
      { error: "GitHub doesn't know the App's Client ID (GITHUB_CLIENT_ID on the proxy)." },
      400,
    );
  if (!res.ok || out.error || typeof out.access_token !== "string")
    return json({ error: githubError(out, res.status), code: out.error ?? null }, 400);
  return json({
    token: out.access_token,
    refresh: out.refresh_token ?? null,
    expiresIn: out.expires_in ?? null,
    refreshExpiresIn: out.refresh_token_expires_in ?? null,
  });
}
