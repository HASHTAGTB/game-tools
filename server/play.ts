import { createHash } from "node:crypto";
import fs from "node:fs/promises";
import path from "node:path";
import { gzipSync } from "node:zlib";
import type { ServerResponse } from "node:http";
import type { Connect, Plugin } from "vite";
import { RENPY } from "../src/shared/play/version.ts";
import { unzip, writeZip, zipIndex } from "./zip.ts";

/** Ren'Py for the browser, at <base>renpy/<version>/: the Play view (src/shared/lib/play.ts) runs the story's game with
 *  it. Served in dev, copied into the build, so GitHub Pages has it too. Downloaded from renpy.org the first time (about
 *  20 MB) and kept in node_modules/.cache. The game isn't in here: the app reads it from the folder that's open.
 *
 *  - renpy.js, renpy-pre.js, renpy.wasm, renpy-data.bin (renpy.data, gzipped): the engine (Ren'Py's "web" download)
 *  - sdk.zip: Ren'Py's own Python code, which a web build normally has next to the game (from the SDK's zip) */

const DOWNLOAD = `https://www.renpy.org/dl/${RENPY}/renpy-${RENPY}`;
/** SHA-256 of what's downloaded. `web`: as in the version's checksums.txt on renpy.org. `code`: of the part taken from
 *  the SDK's zip. A wrong one says what it got. */
const SUMS = {
  web: "8e77b88df5ab00c8ad66e02222aed24de91888dca77410cd2fbdd161dc55fad0",
  code: "7e69551d9ea579c09524a43a679cc79024612dbea47fe938b3c2e0c575ee3457",
};
const CACHE = path.resolve(import.meta.dirname, "../node_modules/.cache/renpy-web", RENPY);
const FILES: Record<string, string> = {
  "renpy.js": "text/javascript",
  "renpy-pre.js": "text/javascript",
  "renpy.wasm": "application/wasm",
  "renpy-data.bin": "application/octet-stream",
  "sdk.zip": "application/zip",
};
/** The end of the SDK's zip that has its index. */
const TAIL = 1 << 20;

/** `range`: like "bytes=0-99", only that part. */
async function download(url: string, range?: string) {
  const res = await fetch(url, range ? { headers: { Range: range } } : {});
  if (res.status !== (range ? 206 : 200))
    throw new Error(`Couldn't get Ren'Py: ${url} answered ${res.status} ${res.statusText}`);
  return { data: Buffer.from(await res.arrayBuffer()), range: res.headers.get("content-range") };
}

function check(what: keyof typeof SUMS, data: Buffer) {
  const sum = createHash("sha256").update(data).digest("hex");
  if (sum !== SUMS[what])
    throw new Error(`Ren'Py's download isn't the expected one (${what}: ${sum}).`);
}

type Files = { name: string; data: Buffer }[];

async function engine(): Promise<Files> {
  const { data: zip } = await download(`${DOWNLOAD}-web.zip`);
  check("web", zip);
  const index = zipIndex(zip, zip.length);
  const read = (name: string) =>
    unzip(
      zip,
      0,
      index.find((f) => f.name === `web/${name}`)!,
    );
  return [
    ...["renpy.js", "renpy-pre.js", "renpy.wasm"].map((name) => ({ name, data: read(name) })),
    // a third of the size packed, which GitHub Pages only does with types it knows. Not named .gz: some servers
    // unpack those on the way
    { name: "renpy-data.bin", data: gzipSync(read("renpy.data"), { level: 9 }) },
  ];
}

/** Ren'Py's Python code as the engine wants it: compiled only, next to each other. The SDK is 160 MB, so only the part
 *  of its zip that has it is downloaded. */
async function pythonCode(): Promise<Files> {
  const url = `${DOWNLOAD}-sdk.zip`;
  const tail = await download(url, `bytes=-${TAIL}`);
  const top = `renpy-${RENPY}-sdk/`;
  const files = zipIndex(tail.data, Number(tail.range?.split("/")[1]));
  const main = files.find((f) => f.name === `${top}renpy.py`)!;
  const code = files.filter((f) => f.name.startsWith(`${top}renpy/`));
  const part = async (from: number, to: number) =>
    (await download(url, `bytes=${from}-${to - 1}`)).data;
  const start = code[0].at;
  const [codeZip, mainZip] = await Promise.all([
    part(start, code.at(-1)!.end),
    part(main.at, main.end),
  ]);
  check("code", Buffer.concat([codeZip, mainZip]));
  const packed = code
    .filter((f) => !/\.py$|\/$/.test(f.name))
    .map((f) => ({
      name: f.name.slice(top.length).replace(/__pycache__\/(.+)\.cpython-\d+\.pyc$/, "$1.pyc"),
      data: unzip(codeZip, start, f),
    }));
  packed.push({ name: "main.py", data: unzip(mainZip, main.at, main) });
  return [{ name: "sdk.zip", data: writeZip(packed) }];
}

/** Gets everything into CACHE, if it isn't there yet. */
async function getAll() {
  if (await fs.stat(CACHE).catch(() => null)) return;
  const files = (await Promise.all([engine(), pythonCode()])).flat();
  // under its name only once it's complete
  const part = `${CACHE}.${process.pid}.part`;
  await fs.rm(part, { recursive: true, force: true });
  await fs.mkdir(part, { recursive: true });
  await Promise.all(files.map(({ name, data }) => fs.writeFile(path.join(part, name), data)));
  await fs.rename(part, CACHE);
}

let getting: Promise<void> | null = null;
const getOnce = () =>
  (getting ??= getAll().finally(() => {
    getting = null;
  }));

async function send(res: ServerResponse, name: string) {
  try {
    await getOnce();
    const data = await fs.readFile(path.join(CACHE, name));
    res.setHeader("Content-Type", FILES[name]);
    res.setHeader("Cache-Control", "max-age=31536000, immutable"); // its address has the version
    res.end(data);
  } catch (e) {
    res.statusCode = 500;
    res.end(e instanceof Error ? e.message : String(e));
  }
}

const serve = (req: Connect.IncomingMessage, res: ServerResponse, next: () => void) => {
  const [, version, name] = /\/renpy\/([\d.]+)\/([\w.-]+)(?:\?.*)?$/.exec(req.url ?? "") ?? [];
  if (version !== RENPY || !Object.hasOwn(FILES, name)) return next();
  void send(res, name);
};

export function play(): Plugin {
  return {
    name: "renpy",
    configureServer: (s) => {
      s.middlewares.use(serve);
    },
    async generateBundle() {
      await getOnce();
      for (const name of Object.keys(FILES))
        this.emitFile({
          type: "asset",
          fileName: `renpy/${RENPY}/${name}`,
          source: await fs.readFile(path.join(CACHE, name)),
        });
    },
  };
}
