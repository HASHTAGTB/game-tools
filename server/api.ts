/** Tiny file API mounted into the Vite dev/preview server. Every tool reads and writes files under one root folder
 *  you choose (normally the story vault; tool data lives in its `.game-tools/` folder). Paths are relative to the root
 *  and can't leave it. */
import { execFile } from "node:child_process";
import { randomUUID } from "node:crypto";
import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import type { IncomingMessage, ServerResponse } from "node:http";
import type { Plugin } from "vite";

const ROOT = path.resolve(import.meta.dirname, "..");
/** GAME_TOOLS_CONFIG points a second server at its own config (e.g. a test copy of the vault). */
const CONFIG = process.env.GAME_TOOLS_CONFIG
  ? path.resolve(process.env.GAME_TOOLS_CONFIG)
  : path.join(ROOT, "config.json");
const DEFAULT_DIR = path.join(ROOT, "characters");

type Config = { root: string };

/** Older configs held `dataDir`, the Prompt Builder's character folder. Inside a vault that was CANON/01_Characters,
 *  so the vault root is two levels up; any other folder simply becomes the root (the client moves its files). */
function fromLegacy(dataDir: string) {
  const m = dataDir.match(/^(.*?)[\\/]+CANON[\\/]+01_Characters[\\/]*$/);
  return m ? m[1] : dataDir;
}

/** The config as last read or written: every request needs it, so it's read from disk only once
 *  (editing config.json by hand needs a server restart; the app's own changes go through POST /api/config). */
let config: Config | null = null;

async function readConfig(): Promise<Config> {
  if (config) return config;
  const c = await readConfigFile();
  return (config ??= c); // a POST /api/config that landed during the read wins
}

async function readConfigFile(): Promise<Config> {
  try {
    const c = JSON.parse(await fs.readFile(CONFIG, "utf8"));
    if (typeof c.root === "string" && c.root) return { root: c.root };
    if (typeof c.dataDir === "string" && c.dataDir) return { root: fromLegacy(c.dataDir) };
  } catch {
    /* no config yet */
  }
  return { root: DEFAULT_DIR };
}

const expand = (p: string) => path.resolve(ROOT, p.trim().replace(/^~(?=$|\/)/, os.homedir()));

type Run = { stdout: string; code: number | string | null };
const run = (cmd: string, args: string[]) =>
  new Promise<Run>((resolve) => {
    execFile(cmd, args, { windowsHide: true }, (err, stdout) => {
      resolve({ stdout, code: err ? (err.code ?? 1) : 0 });
    });
  });

const TITLE = "Folder for the tools' data (the story vault)";

/** Opens the OS's own folder dialog on this machine (the server runs locally, so the browser can't give us a real path).
 *  Returns the chosen folder, or null if the dialog was closed. Throws if no dialog program is available. */
async function pickFolder(start: string): Promise<string | null> {
  const tries: [string, string[]][] =
    process.platform === "darwin"
      ? [
          [
            "osascript",
            [
              "-e",
              `POSIX path of (choose folder with prompt ${JSON.stringify(TITLE)} default location (POSIX file ${JSON.stringify(start)}))`,
            ],
          ],
        ]
      : process.platform === "win32"
        ? [
            [
              "powershell",
              [
                "-NoProfile",
                "-STA",
                "-Command",
                "Add-Type -AssemblyName System.Windows.Forms; $d = New-Object System.Windows.Forms.FolderBrowserDialog; " +
                  `$d.Description = '${TITLE}'; $d.SelectedPath = '${start.replaceAll("'", "''")}'; ` +
                  "if ($d.ShowDialog() -eq 'OK') { $d.SelectedPath }",
              ],
            ],
          ]
        : [
            [
              "zenity",
              ["--file-selection", "--directory", `--title=${TITLE}`, `--filename=${start}/`],
            ],
            ["kdialog", ["--getexistingdirectory", start, "--title", TITLE]],
            ["yad", ["--file", "--directory", `--title=${TITLE}`, `--filename=${start}/`]],
            [
              "qarma",
              ["--file-selection", "--directory", `--title=${TITLE}`, `--filename=${start}/`],
            ],
          ];
  for (const [cmd, args] of tries) {
    const r = await run(cmd, args);
    if (r.code === "ENOENT") continue; // not installed, try the next one
    const picked = r.stdout.trim();
    return r.code === 0 && picked ? picked : null; // non-zero exit = dialog cancelled
  }
  throw new Error(
    process.platform === "linux"
      ? "No folder dialog found. Install zenity or kdialog."
      : "Could not open the folder dialog.",
  );
}

/** Absolute path of `rel` inside `root`. Rejects anything that would leave the root. */
function inRoot(root: string, rel: string | null) {
  const clean = (rel ?? "").replaceAll("\\", "/");
  if (clean.startsWith("/") || clean.split("/").includes(".."))
    throw new Error(`invalid path ${rel}`);
  const full = path.resolve(root, clean);
  if (full !== root && !full.startsWith(root + path.sep)) throw new Error(`invalid path ${rel}`);
  return full;
}

const RAW_TYPES: Record<string, string> = {
  ".png": "image/png",
  ".jpg": "image/jpeg",
  ".jpeg": "image/jpeg",
  ".webp": "image/webp",
  ".avif": "image/avif",
  ".gif": "image/gif",
  ".svg": "image/svg+xml",
};

const codeOf = (e: unknown) => (e instanceof Error && "code" in e ? e.code : undefined);
const missing = (e: unknown) => codeOf(e) === "ENOENT" || codeOf(e) === "ENOTDIR";

async function writeAtomic(file: string, data: string | Buffer) {
  await fs.mkdir(path.dirname(file), { recursive: true });
  const tmp = `${file}.tmp`;
  await fs.writeFile(tmp, data, "utf8");
  await fs.rename(tmp, file);
}

async function rawBody(req: IncomingMessage) {
  const chunks: Buffer[] = [];
  for await (const c of req) chunks.push(c as Buffer);
  return Buffer.concat(chunks);
}

async function body(req: IncomingMessage): Promise<Record<string, unknown>> {
  const data = await rawBody(req);
  return data.length ? JSON.parse(data.toString("utf8")) : {};
}

function send(res: ServerResponse, status: number, data: unknown) {
  res.statusCode = status;
  res.setHeader("Content-Type", "application/json");
  res.end(JSON.stringify(data));
}

/** Answers `missing` instead of throwing when the file or folder isn't there. */
async function unlessMissing<T>(read: () => Promise<T>, missingAnswer: T): Promise<T> {
  try {
    return await read();
  } catch (e) {
    if (missing(e)) return missingAnswer;
    throw e;
  }
}

/** Every file below `full`, as root-relative paths; dot-folders (.git, .obsidian) aren't looked into. */
async function walkFiles(root: string, full: string) {
  const rel = path.relative(root, full).split(path.sep).filter(Boolean).join("/");
  const out: string[] = [];
  const walk = async (dir: string, at: string) => {
    // a folder that can't be read (gone mid-walk, no permission) is skipped, like the per-folder fallback does
    const entries = await fs.readdir(dir, { withFileTypes: true }).catch(() => []);
    await Promise.all(
      entries
        .filter((e) => !e.name.startsWith("."))
        .map(async (e) => {
          const p = at ? `${at}/${e.name}` : e.name;
          if (e.isDirectory()) await walk(path.join(dir, e.name), p);
          else if (e.isFile()) out.push(p);
        }),
    );
  };
  await walk(full, rel);
  // sibling folders are read in parallel, so sort: callers rely on a stable order (first duplicate name wins)
  return out.sort();
}

async function move(root: string, from: unknown, to: unknown) {
  if (typeof from !== "string" || typeof to !== "string") throw new TypeError("from or to missing");
  const src = inRoot(root, from),
    dst = inRoot(root, to);
  if (src === root || dst === root) throw new Error("can't move the root folder");
  if (dst === src || dst.startsWith(src + path.sep))
    throw new Error("can't move a folder into itself");
  // a different case of the same name (Rin.md → rin.md) is the same file on case-insensitive disks
  // (on a case-sensitive disk rin.md and Rin.md can be two files: only the same file may be "overwritten")
  const there = await fs.stat(dst).catch(() => null);
  if (there) {
    const self = await fs.stat(src);
    if (there.ino !== self.ino || there.dev !== self.dev) throw new Error(`${to} already exists`);
  }
  await fs.mkdir(path.dirname(dst), { recursive: true });
  await fs.rename(src, dst);
}

/** The Play view's game reads its files itself, from a sandboxed frame, which is another site to the browser. With this
 *  key, new with every server start and only told to the app, a file may be read from anywhere. */
const PLAY_KEY = randomUUID();

/** Every file below `full`, when it changed and its size, in one go. */
async function filesIn(root: string, full: string) {
  const files = await Promise.all(
    (await walkFiles(root, full)).map(async (p) => {
      const st = await fs.stat(path.join(root, p)).catch(() => null);
      return st ? [[p, st.mtimeMs, st.size] as const] : [];
    }),
  );
  return { key: PLAY_KEY, files: files.flat() };
}

async function sendRaw(res: ServerResponse, full: string, key: string | null) {
  if (key === PLAY_KEY) res.setHeader("Access-Control-Allow-Origin", "*");
  const data = await unlessMissing(() => fs.readFile(full), null);
  if (!data) return send(res, 404, { error: "not found" });
  res.statusCode = 200;
  res.setHeader(
    "Content-Type",
    RAW_TYPES[path.extname(full).toLowerCase()] ?? "application/octet-stream",
  );
  res.end(data);
}

type FsRequest = { req: IncomingMessage; root: string; full: string };

/** The /api/fs/ routes: `full` is the `?path=` inside the root. */
const FS_ROUTES: Record<string, (r: FsRequest) => Promise<unknown>> = {
  "GET /api/fs/list": async ({ full }) => {
    const entries = await unlessMissing(() => fs.readdir(full, { withFileTypes: true }), []);
    return entries
      .filter((e) => e.isFile() || e.isDirectory())
      .map((e) => ({
        name: e.name,
        kind: e.isDirectory() ? "directory" : "file",
      }));
  },
  "GET /api/fs/walk": ({ root, full }) => walkFiles(root, full),
  "GET /api/fs/files": ({ root, full }) => filesIn(root, full),
  "GET /api/fs/stat": ({ full }) =>
    unlessMissing(
      async () => {
        const st = await fs.stat(full);
        return { mtime: st.isFile() ? st.mtimeMs : null };
      },
      { mtime: null },
    ),
  "GET /api/fs/file": ({ full }) =>
    unlessMissing(async () => {
      const [text, st] = await Promise.all([fs.readFile(full, "utf8"), fs.stat(full)]);
      return { text, mtime: st.mtimeMs };
    }, null),
  "PUT /api/fs/file": async ({ req, full }) => {
    const { text } = await body(req);
    if (typeof text !== "string") throw new TypeError("text missing");
    await writeAtomic(full, text);
    return { mtime: (await fs.stat(full)).mtimeMs };
  },
  "PUT /api/fs/raw": async ({ req, full }) => {
    await writeAtomic(full, await rawBody(req));
    return { ok: true };
  },
  "DELETE /api/fs/file": async ({ full }) => {
    await fs.rm(full, { force: true });
    return { ok: true };
  },
  "POST /api/fs/move": async ({ req, root }) => {
    const { from, to } = await body(req);
    await move(root, from, to);
    return { ok: true };
  },
  "DELETE /api/fs/dir": async ({ root, full }) => {
    if (full === root) throw new Error("can't delete the root folder");
    await fs.rm(full, { recursive: true, force: true });
    return { ok: true };
  },
  "POST /api/fs/dir": async ({ full }) => {
    await fs.mkdir(full, { recursive: true });
    return { ok: true };
  },
};

async function setRoot(req: IncomingMessage) {
  const { root } = await body(req);
  if (typeof root !== "string" || !root.trim()) throw new Error("root missing");
  const dir = expand(root);
  await fs.mkdir(dir, { recursive: true });
  await writeAtomic(CONFIG, `${JSON.stringify({ root: dir }, null, 2)}\n`);
  config = { root: dir };
  return { root: dir };
}

// ---------------------------------------------------------------- history (the History popup)

/** git's output, run in the root folder; null if it failed (no commits yet, unknown commit, no git). */
const git = (root: string, args: string[]) =>
  new Promise<string | null>((resolve) => {
    execFile(
      "git",
      ["-c", "core.quotePath=false", ...args],
      { cwd: root, windowsHide: true, maxBuffer: 256 << 20 },
      (err, stdout) => resolve(err ? null : stdout),
    );
  });

const hasGit = (root: string) =>
  fs.stat(path.join(root, ".git")).then(
    () => true,
    () => false,
  );

const param = (req: IncomingMessage, key: string) =>
  new URL(req.url ?? "/", "http://x").searchParams.get(key);
const OID = /^[0-9a-f]{40,64}$/;
/** What a commit without parents is compared with. */
const EMPTY_TREE = "4b825dc642cb6eb9a060e54bf8d69288fbee4904";

/** Commits from HEAD back, newest first; null when the root folder has no .git of its own. */
async function gitLog(req: IncomingMessage, cfg: Config) {
  const root = path.resolve(cfg.root);
  if (!(await hasGit(root))) return null;
  const skip = Math.max(0, Number(param(req, "skip")) || 0);
  const limit = Math.min(500, Math.max(1, Number(param(req, "limit")) || 50));
  const out = await git(root, [
    "log",
    `--skip=${skip}`,
    `--max-count=${limit}`,
    "--format=%H%x1f%P%x1f%an%x1f%at%x1f%s%x1e",
    "HEAD",
  ]);
  return (out ?? "")
    .split("\u001E")
    .map((s) => s.trim())
    .filter(Boolean)
    .map((line) => {
      const [oid, parents, author, at, message] = line.split("\u001F");
      return {
        oid,
        parent: parents.split(" ")[0] || null,
        author,
        time: Number(at) * 1000,
        message,
      };
    });
}

/** The files a commit changed against its (first) parent, with added and removed line counts. */
async function gitFiles(req: IncomingMessage, cfg: Config) {
  const root = path.resolve(cfg.root);
  const oid = param(req, "oid") ?? "";
  const parent = param(req, "parent") || EMPTY_TREE;
  if (!OID.test(oid) || !OID.test(parent)) throw new Error("bad commit id");
  const out = await git(root, [
    "diff",
    "--no-renames",
    "--no-ext-diff",
    "--no-textconv",
    "--minimal",
    "--raw",
    "--numstat",
    parent,
    oid,
  ]);
  if (out === null) throw new Error(`can't read commit ${oid.slice(0, 7)}`);
  return parseDiff(out);
}

/** A story path from the query: relative, inside the root folder. */
function storyPath(req: IncomingMessage) {
  const p = param(req, "path") ?? "";
  if (!p || p.startsWith("/") || p.split("/").some((s) => s === ".." || s === "." || !s))
    throw new Error("bad path");
  return p;
}

/** The commits that changed one file, newest first, each with the file's path then (it follows renames); null when
 *  the root folder has no .git of its own. */
async function gitFileLog(req: IncomingMessage, cfg: Config) {
  const root = path.resolve(cfg.root);
  if (!(await hasGit(root))) return null;
  const file = storyPath(req);
  const out = await git(root, [
    "log",
    "--follow",
    // a merge lists the names it changed against its first parent (else none, and it would be left out)
    "--diff-merges=first-parent",
    "--name-only",
    "--format=%x1e%H%x1f%P%x1f%an%x1f%at%x1f%s",
    "HEAD",
    "--",
    file,
  ]);
  return (out ?? "")
    .split("\u001E")
    .map((s) => s.trim())
    .filter(Boolean)
    .map((chunk) => {
      const [head, ...names] = chunk.split("\n").filter(Boolean);
      const [oid, parents, author, at, message] = head.split("\u001F");
      return {
        commit: {
          oid,
          parent: parents.split(" ")[0] || null,
          author,
          time: Number(at) * 1000,
          message,
        },
        path: names.at(-1) ?? file,
      };
    });
}

/** One file's text as a commit had it; null text: the commit has no such file (it deleted it). Only from the root
 *  folder's own .git (else git would read a repository around it). */
async function gitShow(req: IncomingMessage, cfg: Config) {
  const root = path.resolve(cfg.root);
  if (!(await hasGit(root))) throw new Error("the folder has no git history");
  const oid = param(req, "oid") ?? "";
  if (!OID.test(oid)) throw new Error("bad commit id");
  const file = storyPath(req);
  const fail = () => new Error(`can't read ${file} at ${oid.slice(0, 7)}`);
  const entry = await git(root, ["ls-tree", oid, "--", file]);
  if (entry === null) throw fail();
  if (!entry.trim()) return { text: null };
  const out = await git(root, ["cat-file", "blob", `${oid}:${file}`]);
  if (out === null) throw fail();
  return { text: out };
}

const STATUS: Record<string, string> = { A: "added", D: "deleted" };

/** `git diff --raw --numstat`: the raw lines (":100644 100644 a b M\tpath") give each file's status, the numstat
 *  lines ("3\t1\tpath", "-" for binary) its counts. */
function parseDiff(out: string) {
  const status = new Map<string, string>();
  const files: {
    path: string;
    status: string;
    added: number;
    removed: number;
  }[] = [];
  for (const line of out.split("\n")) {
    const raw = line.match(/^:.* (\w)\t(.*)$/);
    if (raw) status.set(raw[2], STATUS[raw[1]] ?? "changed");
    const m = line.match(/^(-|\d+)\t(-|\d+)\t(.*)$/);
    if (m)
      files.push({
        path: m[3],
        status: status.get(m[3]) ?? "changed",
        added: Number(m[1]) || 0,
        removed: Number(m[2]) || 0,
      });
  }
  return files;
}

/** The routes outside /api/fs/. */
const CONFIG_ROUTES: Record<string, (req: IncomingMessage, cfg: Config) => Promise<unknown>> = {
  "GET /api/config": (_req, cfg) => Promise.resolve(cfg),
  "POST /api/pick-folder": async (_req, cfg) => ({
    root: await pickFolder(cfg.root),
  }),
  "POST /api/config": setRoot,
  "GET /api/git/log": gitLog,
  "GET /api/git/files": gitFiles,
  "GET /api/git/file-log": gitFileLog,
  "GET /api/git/show": gitShow,
};

async function handle(req: IncomingMessage, res: ServerResponse): Promise<boolean> {
  const url = new URL(req.url ?? "/", "http://x");
  if (!url.pathname.startsWith("/api/")) return false;
  const cfg = await readConfig();
  const route = `${req.method} ${url.pathname}`;

  const configRoute = CONFIG_ROUTES[route];
  if (configRoute) return (send(res, 200, await configRoute(req, cfg)), true);

  if (!url.pathname.startsWith("/api/fs/"))
    return (send(res, 404, { error: `no route ${route}` }), true);
  const root = path.resolve(cfg.root);
  const full = inRoot(root, url.searchParams.get("path"));

  if (route === "GET /api/fs/raw")
    return (await sendRaw(res, full, url.searchParams.get("key")), true);
  const fsRoute = FS_ROUTES[route];
  if (fsRoute) send(res, 200, await fsRoute({ req, root, full }));
  else send(res, 404, { error: `no route ${route}` });
  return true;
}

export function fileApi(): Plugin {
  const serve = async (req: IncomingMessage, res: ServerResponse, next: () => void) => {
    try {
      if (!(await handle(req, res))) next();
    } catch (e) {
      send(res, 400, { error: e instanceof Error ? e.message : String(e) });
    }
  };
  const mw = (req: IncomingMessage, res: ServerResponse, next: () => void) => {
    void serve(req, res, next);
  };
  return {
    name: "game-tools-file-api",
    configureServer: (s) => {
      s.middlewares.use(mw);
    },
    configurePreviewServer: (s) => {
      s.middlewares.use(mw);
    },
  };
}
