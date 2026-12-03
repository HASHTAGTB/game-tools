import { Readable } from "node:stream";
import type { IncomingMessage, ServerResponse } from "node:http";
import type { Plugin } from "vite";
import { handle, type OAuthApp } from "../proxy/handler.ts";

/** The git proxy (proxy/handler.ts) inside the Vite dev and preview server, at /git-proxy, so the synced-folder mode
 *  works on localhost without the Cloudflare Worker. Same origin there, so any origin may use it. `app`: the GitHub
 *  App for "Sign in with GitHub" (GITHUB_CLIENT_ID and GITHUB_CLIENT_SECRET in .env.local). */
export function gitProxy(app: OAuthApp | null = null): Plugin {
  const mount = (
    register: (fn: (req: IncomingMessage, res: ServerResponse, next: () => void) => void) => void,
  ) =>
    register((req, res, next) => {
      if (!req.url?.match(/^(\/[^/]+)?\/git-proxy\//)) return next();
      const url = new URL(
        req.url.replace(/^.*?\/git-proxy\//, "/git-proxy/"),
        `http://${req.headers.host}`,
      );
      const headers = new Headers();
      for (const [k, v] of Object.entries(req.headers))
        if (v !== undefined) headers.set(k, Array.isArray(v) ? v.join(", ") : v);
      const body =
        req.method === "GET" || req.method === "HEAD"
          ? undefined
          : (Readable.toWeb(req) as ReadableStream);
      handle(
        new Request(url, { method: req.method, headers, body, ...({ duplex: "half" } as object) }),
        null,
        app,
      )
        .then((r) => {
          res.statusCode = r.status;
          r.headers.forEach((v, k) => res.setHeader(k, v));
          if (r.body) Readable.fromWeb(r.body as never).pipe(res);
          else res.end();
        })
        .catch((e) => {
          res.statusCode = 502;
          res.end(String(e));
        });
    });
  return {
    name: "git-proxy",
    // (no return value: Vite would take one for a hook to run after its own middlewares)
    configureServer: (s) => {
      mount((fn) => {
        s.middlewares.use(fn);
      });
    },
    configurePreviewServer: (s) => {
      mount((fn) => {
        s.middlewares.use(fn);
      });
    },
  };
}
