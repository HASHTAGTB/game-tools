import { handle } from "./handler";

/** The Cloudflare Worker: ALLOWED_ORIGINS (wrangler.toml) lists the sites that may use it, comma-separated.
 *  GITHUB_CLIENT_ID (wrangler.toml) and the secret GITHUB_CLIENT_SECRET (`wrangler secret put`) are the GitHub App
 *  for "Sign in with GitHub"; without them only pasted tokens work. */
type Env = { ALLOWED_ORIGINS?: string; GITHUB_CLIENT_ID?: string; GITHUB_CLIENT_SECRET?: string };

export default {
  fetch(req: Request, env: Env) {
    const origins = (env.ALLOWED_ORIGINS ?? "")
      .split(",")
      .map((s) => s.trim())
      .filter(Boolean);
    const app =
      env.GITHUB_CLIENT_ID && env.GITHUB_CLIENT_SECRET
        ? { clientId: env.GITHUB_CLIENT_ID, clientSecret: env.GITHUB_CLIENT_SECRET }
        : null;
    return handle(req, origins, app);
  },
};
