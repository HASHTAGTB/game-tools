import { createReadStream } from "node:fs";
import { readFile } from "node:fs/promises";
import type { ServerResponse } from "node:http";
import { createRequire } from "node:module";
import path from "node:path";
import type { Connect, Plugin } from "vite";

/** Python in the browser (Pyodide) for Trash Games, at <base>pyodide/: from node_modules in dev and preview, copied into
 *  the build. Not bundled: it loads its own files by name, and only once a trash game is opened. */

const DIR = path.dirname(createRequire(import.meta.url).resolve("pyodide/package.json"));
const FILES: Record<string, string> = {
  "pyodide.mjs": "text/javascript",
  "pyodide.asm.mjs": "text/javascript",
  "pyodide.asm.wasm": "application/wasm",
  "python_stdlib.zip": "application/zip",
  "pyodide-lock.json": "application/json",
};

const serve = (req: Connect.IncomingMessage, res: ServerResponse, next: () => void) => {
  const name = /\/pyodide\/([\w.-]+)(?:\?.*)?$/.exec(req.url ?? "")?.[1];
  if (!name || !Object.hasOwn(FILES, name)) return next();
  res.setHeader("Content-Type", FILES[name]);
  createReadStream(path.join(DIR, name)).pipe(res);
};

export function pyodide(): Plugin {
  return {
    name: "pyodide",
    configureServer: (s) => {
      s.middlewares.use(serve);
    },
    async generateBundle() {
      for (const name of Object.keys(FILES))
        this.emitFile({
          type: "asset",
          fileName: `pyodide/${name}`,
          source: await readFile(path.join(DIR, name)),
        });
    },
  };
}
