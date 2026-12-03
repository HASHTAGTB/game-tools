# Git proxy (Cloudflare Worker)

The "This computer + GitHub" mode runs git in the browser. github.com's git and Git LFS endpoints don't
answer web pages (no CORS), so these requests go through this small proxy. It only forwards requests for
the `HASHTAGTB/game` repository and the LFS storage GitHub links to. Tokens pass through it but it keeps
nothing.

It also does the one step of **Sign in with GitHub** a static site can't: turning GitHub's one-time code into
a token, which needs the GitHub App's secret (`oauth/` routes in `handler.ts`).

The free Workers plan is enough: 100k requests a day, and 100 MB per request body. That means each single
media file pushed must stay under 100 MB.

## Deploy (once)

```sh
cd proxy
pnpm dlx wrangler login     # opens the browser, free Cloudflare account
pnpm dlx wrangler deploy    # prints the URL, e.g. https://game-tools-git.<you>.workers.dev
```

Then tell the Pages build where it is: GitHub → game-tools → Settings → Secrets and variables → Actions →
**Variables** → New variable `GIT_PROXY` = that URL (no slash at the end). The next deploy of the site
uses it.

If the site moves to another address, add it to `ALLOWED_ORIGINS` in `wrangler.toml` and deploy again.

## Locally

`pnpm dev` and `pnpm start` have the same proxy built in at `/git-proxy` (server/gitProxy.ts), so the
mode can be tried on localhost without the Worker.

## Sign in with GitHub (once)

Without this the login screen only takes pasted tokens.

1. **Create the App**: [github.com/settings/apps/new](https://github.com/settings/apps/new), signed in as HASHTAGTB.
   - Name: anything free, e.g. `game-tools-hashtagtb`. Homepage URL: the site's address.
   - **Callback URL**: the site's address with the slash at the end (e.g. `https://hashtagtb.github.io/game-tools/`),
     and with **Add Callback URL** also `http://localhost:7871/` for trying it locally.
   - Keep **Expire user authorization tokens** on (tokens last 8 hours and the app renews them).
   - Leave _Request user authorization during installation_ and _Device Flow_ off. Webhook: untick **Active**.
   - **Repository permissions → Contents: Read and write** (Metadata: read comes with it). Nothing else.
   - Where can it be installed: _Only on this account_.
2. **Install it**: the App's page → Install App → HASHTAGTB → _Only select repositories_ → `game`.
   A signed-in token can only ever reach the repositories it's installed on, whoever signs in.
3. **Client secret**: the App's page → General → _Generate a new client secret_. Copy it.
4. **Give both to the Worker**: put the **Client ID** (`Iv23…`) into `GITHUB_CLIENT_ID` in `wrangler.toml`, then

   ```sh
   pnpm dlx wrangler secret put GITHUB_CLIENT_SECRET   # paste the secret
   pnpm dlx wrangler deploy
   ```

5. **Locally**: `.env.local` in game-tools (git ignores it), then restart `pnpm dev` / `pnpm start`:

   ```sh
   GITHUB_CLIENT_ID=Iv23…
   GITHUB_CLIENT_SECRET=…
   ```

Other people need write access to `HASHTAGTB/game` as usual; signing in only proves who they are. If someone gets
"isn't installed" or GitHub won't let them authorize, set the App to _Any account_ under Advanced (it still only works
where it's installed).
