import { GIT_PROXY } from "./env";
import { renewToken, type SignedIn } from "./githubLogin";
import { openDb, req } from "./idb";
import { limiter } from "./toolState";

/** The GitHub account (token, sign-in renewal, who commits) and GitHub's REST API. Shared by both modes that save to
 *  GitHub: GitHub only (github.ts) and the synced folder (git/sync.ts). Neither mode's unsaved changes live here, so
 *  forgetting the account never touches them. */

/** The story vault. Fixed: every author works on this repository and branch. */
export const REPO = { owner: "HASHTAGTB", repo: "game", branch: "main" } as const;

export type GitHubConfig = {
  token: string;
  login: string;
  /** GitHub user id, for the noreply commit email. */ id?: number;
  /** Signed in with GitHub (githubLogin.ts): the token runs out at `expires` (ms) and `refresh` gets a new one, until
   *  `refreshExpires`. A pasted token has none of these. */
  refresh?: string;
  expires?: number;
  refreshExpires?: number;
};

export class GitHubError extends Error {
  status: number;
  constructor(status: number, message: string) {
    super(message);
    this.status = status;
  }
}

// ---------------------------------------------------------------- this browser's GitHub data

let dbp: Promise<IDBDatabase> | null = null;
const db = () => (dbp ??= openDb("game-tools-github", (d) => d.createObjectStore("kv")));
/** The "game-tools-github" key-value store: the account here ("config"), GitHub only's pending changes (github.ts). */
export async function kv<T>(
  mode: IDBTransactionMode,
  fn: (s: IDBObjectStore) => IDBRequest,
): Promise<T> {
  return req(fn((await db()).transaction("kv", mode).objectStore("kv")));
}

let config: GitHubConfig | null | undefined;
const keep = async (c: GitHubConfig) => {
  config = c;
  await kv("readwrite", (s) => s.put(c, "config"));
};

export async function getConfig() {
  if (config === undefined)
    config = (await kv<GitHubConfig | undefined>("readonly", (s) => s.get("config"))) ?? null;
  return config;
}

async function cfg() {
  const c = await getConfig();
  if (!c) throw new Error("Not connected to GitHub.");
  return c;
}

/** Get a new token this long before the old one runs out, so a long sync doesn't start with a dying one. */
const RENEW_EARLY_MS = 10 * 60_000;
let renewing: Promise<string> | null = null;

/** The token to use now. A signed-in one is renewed first when it's about to run out. */
export async function freshToken(): Promise<string> {
  const c = await cfg();
  if (!c.refresh || !c.expires || Date.now() < c.expires - RENEW_EARLY_MS) return c.token;
  return (renewing ??= (async () => {
    try {
      const t = await renewToken(c.refresh!).catch((e) => {
        throw new GitHubError(
          401,
          `GitHub sign-in ran out (${e instanceof Error ? e.message : e}). Sign out under Data folder and sign in again.`,
        );
      });
      await keep({ ...c, ...stored(t) });
      return t.token;
    } finally {
      renewing = null;
    }
  })());
}

/** What's kept of a sign-in: expiry times as dates. */
const stored = (t: SignedIn) => ({
  token: t.token,
  refresh: t.refresh ?? undefined,
  expires: t.expiresIn ? Date.now() + t.expiresIn * 1000 : undefined,
  refreshExpires: t.refreshExpiresIn ? Date.now() + t.refreshExpiresIn * 1000 : undefined,
});

/** Who commits: the token's GitHub account, with its private noreply email. */
export async function author(): Promise<{ name: string; email: string }> {
  let c = await cfg();
  if (!c.login || !c.id) {
    const user = (await call<{ login: string; id: number }>("GET", "/user")).data;
    await keep((c = { ...c, login: user.login, id: user.id }));
  }
  return { name: c.login, email: `${c.id}+${c.login}@users.noreply.github.com` };
}

// ---------------------------------------------------------------- REST calls

const API = "https://api.github.com";
/** Requests to GitHub at once. Callers ask for as many files as they like; this keeps it to a few at a time. */
export const inFlight = limiter(8);
export const repoPath = `/repos/${encodeURIComponent(REPO.owner)}/${encodeURIComponent(REPO.repo)}`;

/** A REST request with the token (`token`: another one, while connecting; `raw`: a blob's bytes). */
async function request(
  method: string,
  path: string,
  o: { body?: unknown; headers?: Record<string, string>; token?: string; raw?: boolean } = {},
) {
  const token = o.token ?? (config ? await freshToken() : undefined);
  return fetch(API + path, {
    method,
    // the browser's HTTP cache would hand back a stale branch; freshness is checked with ETags instead
    cache: "no-store",
    headers: {
      Accept: o.raw ? "application/vnd.github.raw" : "application/vnd.github+json",
      "X-GitHub-Api-Version": "2022-11-28",
      ...(token ? { Authorization: `Bearer ${token}` } : {}),
      ...(o.body !== undefined ? { "Content-Type": "application/json" } : {}),
      ...o.headers,
    },
    body: o.body !== undefined ? JSON.stringify(o.body) : undefined,
  });
}

function refusal(res: Response, message?: string) {
  const msg =
    res.status === 401
      ? "GitHub refused the token (expired or revoked?). Sign out under Data folder and sign in again."
      : res.status === 403 && res.headers.get("x-ratelimit-remaining") === "0"
        ? "GitHub's hourly request limit is used up. Try again later."
        : res.status === 404
          ? "GitHub can't find the repository or branch (or the token can't see it)."
          : `GitHub: ${message ?? res.statusText}`;
  return new GitHubError(res.status, msg);
}

/** A JSON request. A 304 (with `If-None-Match`) gives `data` null. */
// oxlint-disable-next-line typescript/no-unnecessary-type-parameters -- T names the JSON GitHub sends back
export async function call<T>(
  method: string,
  path: string,
  body?: unknown,
  headers?: Record<string, string>,
  token?: string,
): Promise<{ data: T; res: Response }> {
  // the slot is held until the body is read too: that's the part that takes long for a big tree or blob
  const { res, data } = await inFlight(async () => {
    const res = await request(method, path, { body, headers, token });
    return { res, data: res.status === 304 ? null : await res.json().catch(() => ({})) };
  });
  if (!res.ok && res.status !== 304) throw refusal(res, data?.message);
  return { data, res };
}

/** A blob's raw bytes (images too: the JSON form would be base64 text); null if GitHub has no such blob. */
export const rawBlob = (sha: string) =>
  inFlight(async () => {
    const res = await request("GET", `${repoPath}/git/blobs/${sha}`, { raw: true });
    if (res.status === 404) return null;
    if (!res.ok) throw refusal(res);
    return res.blob();
  });

/** The branch's newest commit, checked cheaply: an unchanged branch costs no rate limit (304). */
let head: { etag: string | null; sha: string } | null = null;
export async function branchHead(): Promise<string> {
  const ref = await call<{ object: { sha: string } }>(
    "GET",
    `${repoPath}/git/ref/heads/${encodeURIComponent(REPO.branch)}`,
    undefined,
    head?.etag ? { "If-None-Match": head.etag } : {},
  );
  if (ref.res.status === 304 && head) return head.sha;
  head = { etag: ref.res.headers.get("etag"), sha: ref.data.object.sha };
  return head.sha;
}

// ---------------------------------------------------------------- connecting

/** Checks the token can push to REPO, then remembers it. `token`: one pasted in, or a sign-in with GitHub
 *  (githubLogin.ts). Unsaved changes of either mode are kept (same repo, new token). */
export async function connect(token: string | SignedIn): Promise<GitHubConfig> {
  const t: SignedIn = typeof token === "string" ? { token: token.trim() } : token;
  if (!t.token) throw new Error("Paste a token.");
  const app = typeof token !== "string";
  const repo = (
    await call<{ permissions?: { push?: boolean } }>("GET", repoPath, undefined, {}, t.token).catch(
      (e) => {
        // a signed-in token only sees repositories the App is installed on
        if (app && e instanceof GitHubError && e.status === 404) {
          throw new GitHubError(
            404,
            `The game-tools GitHub App isn't installed on ${REPO.owner}/${REPO.repo}, or your account can't see it. Ask the owner to install it there.`,
          );
        }
        throw e;
      },
    )
  ).data;
  if (!repo.permissions?.push) {
    throw new Error(
      app
        ? "Your account can read the repository but not write to it (or the App lacks Contents: Read and write)."
        : "This token can read the repository but not write to it. Give it Contents: Read and write.",
    );
  }
  await call("GET", `${repoPath}/git/ref/heads/${REPO.branch}`, undefined, {}, t.token);
  const user = (
    await call<{ login: string; id: number }>("GET", "/user", undefined, {}, t.token).catch(
      () => null,
    )
  )?.data;
  const c = { ...stored(t), login: user?.login ?? "", id: user?.id };
  await keep(c);
  for (const fn of accountListeners) fn();
  return c;
}

/** Forget the token. Unsaved changes stay where they are (GitHub only drops its own first: github.ts). */
export async function forgetToken() {
  config = null;
  head = null;
  await kv("readwrite", (s) => s.delete("config"));
  for (const fn of accountListeners) fn();
}

const accountListeners = new Set<() => void>();
/** Called when the account changes (connected anew, forgotten): what was read with the old token may be stale. */
export function onAccountChange(fn: () => void) {
  accountListeners.add(fn);
  return () => {
    accountListeners.delete(fn);
  };
}

// ---------------------------------------------------------------- git and Git LFS over the proxy

/** The repo for git and Git LFS (git/sync.ts, lfs.ts), with the token to use now. */
export type Remote = { url: string; token: string };

/** git and Git LFS go through the proxy (env.ts GIT_PROXY): github.com doesn't answer web pages itself. */
export async function gitRemote(): Promise<Remote> {
  if (!GIT_PROXY)
    throw new Error("This site has no sync proxy set up (see proxy/README.md in game-tools).");
  return { url: `https://github.com/${REPO.owner}/${REPO.repo}.git`, token: await freshToken() };
}
