import { GIT_PROXY } from "./env";
import type { StaticMode } from "./workspace";

/** "Sign in with GitHub": the game-tools GitHub App, the web redirect flow.
 *
 *  1. `startSignIn` sends the page to GitHub's own sign-in and "Authorize" page (passkeys, 2FA, all of GitHub's ways).
 *  2. GitHub sends it back to the site's root with a one-time `code`.
 *  3. `finishSignIn` hands the code to the proxy (proxy/handler.ts), which turns it into a token with the App's
 *     secret (a static site can't keep one). PKCE and `state` make sure the code is ours and only we can use it.
 *
 *  The token only reaches the repositories the App is installed on, and lasts 8 hours; `renewToken` gets a new one
 *  (githubApi.ts does it on its own) with the refresh token, which lasts about 6 months. */

export type SignedIn = {
  token: string;
  refresh?: string | null;
  expiresIn?: number | null;
  refreshExpiresIn?: number | null;
};

/** What `startSignIn` leaves for the page GitHub sends back to (same tab, so sessionStorage). */
type Started = { state: string; verifier: string; mode: StaticMode };
const KEY = "game-tools-sign-in";

/** Where GitHub sends people back. It must be one of the App's callback URLs (proxy/README.md). */
export const redirectUri = () => `${location.origin}${import.meta.env.BASE_URL}`;

async function post<T>(path: string, body: unknown): Promise<T> {
  const res = await fetch(`${GIT_PROXY}/oauth/${path}`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(body),
  }).catch(() => null);
  if (!res) throw new Error("Can't reach the sync proxy.");
  const data = (await res.json().catch(() => ({}))) as T & { error?: string };
  if (!res.ok || data.error) throw new Error(data.error ?? `The sync proxy said ${res.status}.`);
  return data;
}

let proxyP: Promise<{ up: boolean; clientId: string | null }> | null = null;
/** Asks the proxy once: is it answering at all (`up`), and has it a GitHub App set up (`clientId`; else only pasted
 *  tokens work). */
export const proxyInfo = () =>
  (proxyP ??= !GIT_PROXY
    ? Promise.resolve({ up: false, clientId: null })
    : fetch(`${GIT_PROXY}/oauth`)
        .then(async (r) => ({
          up: r.ok,
          clientId: r.ok
            ? (((await r.json()) as { clientId?: string | null }).clientId ?? null)
            : null,
        }))
        .catch(() => ({ up: false, clientId: null })));

/** The App's client id, or null when the proxy has no App set up (then only pasted tokens work). */
export const signInClientId = () => proxyInfo().then((i) => i.clientId);

const b64url = (b: Uint8Array) =>
  btoa(String.fromCharCode(...b))
    .replaceAll("+", "-")
    .replaceAll("/", "_")
    .replace(/=+$/, "");
const random = (n: number) => b64url(crypto.getRandomValues(new Uint8Array(n)));

/** Off to GitHub. `mode`: the login screen's mode, to come back to. Doesn't return (the page goes away). */
export async function startSignIn(mode: StaticMode): Promise<void> {
  const clientId = await signInClientId();
  if (!clientId)
    throw new Error(
      "Sign in with GitHub isn't set up on this site's proxy. Paste a token instead.",
    );
  const started: Started = { state: random(16), verifier: random(32), mode };
  sessionStorage.setItem(KEY, JSON.stringify(started));
  const challenge = b64url(
    new Uint8Array(
      await crypto.subtle.digest("SHA-256", new TextEncoder().encode(started.verifier)),
    ),
  );
  const url = new URL("https://github.com/login/oauth/authorize");
  url.search = new URLSearchParams({
    client_id: clientId,
    redirect_uri: redirectUri(),
    state: started.state,
    code_challenge: challenge,
    code_challenge_method: "S256",
  }).toString();
  location.assign(url.toString());
  await new Promise(() => {}); // the page is leaving
}

let finishing: Promise<{ signedIn: SignedIn; mode: StaticMode } | null> | null = null;

/** On coming back from GitHub: the new token, and the mode the sign-in started from. Null when this page load isn't
 *  a return from GitHub. Takes the code out of the address bar either way. Runs once per page load. */
export const finishSignIn = () =>
  (finishing ??= (async () => {
    const q = new URLSearchParams(location.search);
    const code = q.get("code"),
      state = q.get("state"),
      error = q.get("error"),
      about = q.get("error_description");
    if (!state || (!code && !error)) return null;
    let started: Started | null = null;
    try {
      started = JSON.parse(sessionStorage.getItem(KEY) ?? "null");
    } catch {
      /* none */
    }
    sessionStorage.removeItem(KEY);
    for (const k of [
      "code",
      "state",
      "error",
      "error_description",
      "error_uri",
      "setup_action",
      "installation_id",
    ])
      q.delete(k);
    history.replaceState(
      history.state,
      "",
      `${location.pathname}${q.toString() ? `?${q}` : ""}${location.hash}`,
    );

    if (!started || started.state !== state)
      throw new Error(
        "That sign-in didn't start here (or the tab was reloaded meanwhile). Try again.",
      );
    if (error) {
      throw new Error(
        error === "access_denied" ? "Sign-in cancelled on GitHub." : `GitHub: ${about ?? error}`,
      );
    }
    const signedIn = await post<SignedIn>("token", {
      code,
      redirectUri: redirectUri(),
      verifier: started.verifier,
    });
    return { signedIn, mode: started.mode };
  })());

/** A new token for a signed-in one that runs out. */
export const renewToken = (refresh: string) => post<SignedIn>("refresh", { refresh });
