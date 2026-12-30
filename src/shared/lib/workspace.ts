import { folderSupported, STATIC } from "./env";
import { checkClone } from "./git/clone";
import { github } from "./github";
import { getConfig, REPO } from "./githubApi";
import { openDb, req } from "./idb";
import type { Mode } from "./modes";
import { importOldBrowserData } from "./oldBrowserData";
import { joinPath } from "./paths";

/** The one folder every tool works in, normally the story vault. Paths are relative to it and use "/".
 *  Tool data lives under `.game-tools/<tool>/` (Obsidian ignores dot-folders; git still syncs it). Other paths, like the
 *  vault's scene files, are only read.
 *
 *  Where the files are, by mode (modes.ts says what else each mode does):
 *  - server:        the Vite file API (`pnpm dev`), a folder path on this machine
 *  - folder:        a folder picked with the File System Access API (Chromium only)
 *  - folder-github: the same, a clone of the game repo that the sidebar pulls and pushes (git/sync.ts)
 *  - github:        the vault's GitHub repository through the REST API (github.ts); changes wait in this browser until
 *                   the user saves them as a commit
 *  The static build (GitHub Pages) has no server: it starts on the login screen (shared/ui/login.tsx) until one of
 *  the other three is set up. */

/** The modes the static build offers on its login screen. */
export type StaticMode = Exclude<Mode, "server">;

/** `ready` is false while a folder is remembered but the browser wants permission again, or nothing is set up yet
 *  (`picked` false; the static build shows the login screen then, so `mode` is only a stand-in). */
export type Location = {
  mode: Mode;
  label: string;
  ready: boolean;
  picked: boolean;
  /** Name of the data folder (the vault's name in Obsidian). */
  name?: string;
};

export type Entry = { name: string; kind: "file" | "directory" };
export type FileData = { text: string; mtime: number };

/** A file on this computer: when it changed, and what a page that can't use this module can read it from (the file
 *  itself, or an address on the dev server). */
export type LocalFile = { mtime: number; size: number; from: File | string };

export const TOOLS_DIR = ".game-tools";
/** Path of a tool's own data folder. */
export const toolDir = (tool: string) => `${TOOLS_DIR}/${tool}`;

/** Thrown while a picked folder is remembered but the browser wants the user to allow access again. */
export class NeedsPermission extends Error {
  constructor() {
    super("The browser needs permission to use the folder again.");
  }
}

interface Store {
  read(path: string): Promise<FileData | null>;
  /** A file's bytes (images), null if it doesn't exist or this backend can't give them. */
  readBytes(path: string): Promise<Blob | null>;
  write(path: string, text: string): Promise<number>;
  /** Only where the files are on this computer. */
  writeBytes?(path: string, data: Blob): Promise<void>;
  remove(path: string): Promise<void>;
  list(dir: string): Promise<Entry[]>;
  /** Every file under `dir` in one go, not looking into dot-folders (see `walkFiles`). Only where that's cheaper
   *  than listing folder by folder. */
  walk?(dir: string): Promise<string[]>;
  /** Every file under `dir` like `walk`, with what it takes to read them. Only where they're on this computer. */
  files?(dir: string): Promise<Map<string, LocalFile>>;
  /** Last change time of a file, null if it doesn't exist. */
  stat(path: string): Promise<number | null>;
  /** Move or rename a file or a whole folder, any kind of file (images too). `to` must not exist yet. */
  move(from: string, to: string): Promise<void>;
  /** Delete a folder and everything in it. */
  removeDir(dir: string): Promise<void>;
  /** Make an empty folder. Browser storage and GitHub can't hold empty folders: there it does nothing. */
  mkdir(dir: string): Promise<void>;
}

function check(path: string) {
  if (path.startsWith("/") || path.split("/").includes(".."))
    throw new Error(`invalid path ${path}`);
  return path.split("/").filter(Boolean);
}

// ---------------------------------------------------------------- server (Vite file API)

async function api<T>(method: string, url: string, body?: unknown): Promise<T> {
  const r = await fetch(url, {
    method,
    // lets a save started while the tab closes still reach the server (bodies up to 64 KB)
    keepalive: document.visibilityState === "hidden",
    headers: body !== undefined ? { "Content-Type": "application/json" } : undefined,
    body: body !== undefined ? JSON.stringify(body) : undefined,
  });
  const data = await r.json().catch(() => ({}));
  if (!r.ok) throw new Error(data?.error ?? r.statusText);
  return data as T;
}

const q = (path: string) => `?path=${encodeURIComponent(check(path).join("/"))}`;

const server: Store = {
  read: (path) => api("GET", `/api/fs/file${q(path)}`),
  readBytes: async (path) => {
    const r = await fetch(`/api/fs/raw${q(path)}`);
    return r.ok ? r.blob() : null;
  },
  write: async (path, text) =>
    (await api<{ mtime: number }>("PUT", `/api/fs/file${q(path)}`, { text })).mtime,
  writeBytes: async (path, data) => {
    const r = await fetch(`/api/fs/raw${q(path)}`, { method: "PUT", body: data });
    if (!r.ok) throw new Error(`Couldn't write ${path}: ${r.statusText}`);
  },
  remove: async (path) => {
    await api("DELETE", `/api/fs/file${q(path)}`);
  },
  list: (dir) => api("GET", `/api/fs/list${q(dir)}`),
  walk: (dir) => api("GET", `/api/fs/walk${q(dir)}`),
  files: async (dir) => {
    const { key, files } = await api<{ key: string; files: [string, number, number][] }>(
      "GET",
      `/api/fs/files${q(dir)}`,
    );
    return new Map(
      files.map(([p, mtime, size]) => [
        p,
        { mtime, size, from: `${location.origin}/api/fs/raw${q(p)}&key=${key}` },
      ]),
    );
  },
  stat: async (path) =>
    (await api<{ mtime: number | null }>("GET", `/api/fs/stat${q(path)}`)).mtime,
  move: async (from, to) => {
    await api("POST", "/api/fs/move", { from: check(from).join("/"), to: check(to).join("/") });
  },
  removeDir: async (dir) => {
    await api("DELETE", `/api/fs/dir${q(dir)}`);
  },
  mkdir: async (dir) => {
    await api("POST", `/api/fs/dir${q(dir)}`);
  },
};

// ---------------------------------------------------------------- IndexedDB (settings)

const DB_NAME = "game-tools";
let dbp: Promise<IDBDatabase> | null = null;
// "files" held the old browser-only storage; only read once more to bring its data along (oldBrowserData.ts)
const idb = () =>
  (dbp ??= openDb(DB_NAME, (db) => {
    db.createObjectStore("files");
    db.createObjectStore("settings");
  }));

async function tx<T>(
  store: string,
  mode: IDBTransactionMode,
  fn: (s: IDBObjectStore) => IDBRequest<T>,
): Promise<T> {
  return req(fn((await idb()).transaction(store, mode).objectStore(store)));
}
const getSetting = <T>(key: string) => tx<T | undefined>("settings", "readonly", (s) => s.get(key));
const setSetting = (key: string, v: unknown) => tx("settings", "readwrite", (s) => s.put(v, key));
const dropSetting = (key: string) => tx("settings", "readwrite", (s) => s.delete(key));

// ---------------------------------------------------------------- File System Access API (not in TS's DOM lib yet)

type Perm = "granted" | "denied" | "prompt";
export type FileHandle = {
  kind: "file";
  name: string;
  getFile(): Promise<File>;
  createWritable(): Promise<{
    write(d: string | Blob | BufferSource): Promise<void>;
    close(): Promise<void>;
  }>;
};
export type DirHandle = {
  kind: "directory";
  name: string;
  values(): AsyncIterable<FileHandle | DirHandle>;
  getFileHandle(name: string, o?: { create?: boolean }): Promise<FileHandle>;
  getDirectoryHandle(name: string, o?: { create?: boolean }): Promise<DirHandle>;
  removeEntry(name: string, o?: { recursive?: boolean }): Promise<void>;
  queryPermission(o: { mode: "readwrite" }): Promise<Perm>;
  requestPermission(o: { mode: "readwrite" }): Promise<Perm>;
};

type DirPicker = (o: { id: string; mode: "readwrite" }) => Promise<DirHandle>;
const errName = (e: unknown) =>
  e instanceof DOMException || e instanceof Error ? e.name : undefined;

let rootDir: DirHandle | null = null;
const permitted = async (d: DirHandle) =>
  (await d.queryPermission({ mode: "readwrite" })) === "granted";
const notFound = (e: unknown) =>
  errName(e) === "NotFoundError" || errName(e) === "TypeMismatchError";

async function dirAt(parts: string[], create: boolean): Promise<DirHandle | null> {
  if (!rootDir) throw new NeedsPermission();
  let d = rootDir;
  try {
    for (const p of parts) d = await d.getDirectoryHandle(p, { create });
  } catch (e) {
    if (notFound(e)) return null;
    throw e;
  }
  return d;
}

async function fileAt(path: string, create: boolean): Promise<FileHandle | null> {
  const parts = check(path);
  const d = await dirAt(parts.slice(0, -1), create);
  if (!d) return null;
  try {
    return await d.getFileHandle(parts[parts.length - 1], { create });
  } catch (e) {
    if (notFound(e)) return null;
    throw e;
  }
}

const folder: Store = {
  read: async (path) => {
    const f = await (await fileAt(path, false))?.getFile();
    return f ? { text: await f.text(), mtime: f.lastModified } : null;
  },
  readBytes: async (path) => (await (await fileAt(path, false))?.getFile()) ?? null,
  write: async (path, text) => {
    const h = (await fileAt(path, true))!;
    const w = await h.createWritable();
    await w.write(text);
    await w.close();
    return (await h.getFile()).lastModified;
  },
  writeBytes: async (path, data) => {
    const w = await (await fileAt(path, true))!.createWritable();
    await w.write(data);
    await w.close();
  },
  remove: async (path) => {
    const parts = check(path);
    const d = await dirAt(parts.slice(0, -1), false);
    await d?.removeEntry(parts[parts.length - 1]).catch((e) => {
      if (!notFound(e)) throw e;
    });
  },
  list: async (dir) => {
    const d = await dirAt(check(dir), false);
    const out: Entry[] = [];
    if (d) for await (const h of d.values()) out.push({ name: h.name, kind: h.kind });
    return out;
  },
  files: async (dir) => {
    const out = new Map<string, LocalFile>();
    // one that's just being replaced or deleted (git, a build) is left out, instead of failing the whole walk
    const skipGone = (e: unknown) => {
      if (errName(e) === "NotAllowedError") throw e;
    };
    const walk = async (d: DirHandle, at: string) => {
      const inside: Promise<void>[] = [];
      for await (const h of d.values()) {
        if (h.name.startsWith(".")) continue;
        const p = joinPath(at, h.name);
        inside.push(
          h.kind === "directory"
            ? walk(h, p).catch(skipGone)
            : h
                .getFile()
                .then((f) => void out.set(p, { mtime: f.lastModified, size: f.size, from: f }))
                .catch(skipGone),
        );
      }
      await Promise.all(inside);
    };
    const top = await dirAt(check(dir), false);
    if (top) await walk(top, dir);
    return out;
  },
  stat: async (path) => (await (await fileAt(path, false))?.getFile())?.lastModified ?? null,
  // The API has no general move for picked folders: copy the bytes over, then delete the old ones
  move: async (from, to) => {
    const fp = check(from),
      tp = check(to);
    const src = await dirAt(fp.slice(0, -1), false);
    if (!src) throw new Error(`${from} doesn't exist`);
    const dst = (await dirAt(tp.slice(0, -1), true))!;
    const name = fp[fp.length - 1],
      newName = tp[tp.length - 1];
    const h = await entryIn(src, name);
    if (!h) throw new Error(`${from} doesn't exist`);
    // Only the case changes (rin.md → Rin.md) in the same folder: on Windows and macOS both names are one file, so
    // copying onto the new name and deleting the old one would delete it. Go through a temporary name instead.
    if (from.toLowerCase() === to.toLowerCase()) {
      if (name === newName) return;
      // On a case-sensitive disk both names can be listed as two different files: don't overwrite the other one
      if (await entryIn(src, newName)) throw new Error(`${to} already exists`);
      const tmp = `${newName}.moving-${Date.now()}`;
      await copyInto(h, src, tmp);
      await src.removeEntry(name, { recursive: true });
      await copyInto((await entryIn(src, tmp))!, src, newName);
      await src.removeEntry(tmp, { recursive: true });
      return;
    }
    if (await entryIn(dst, newName)) throw new Error(`${to} already exists`);
    await copyInto(h, dst, newName);
    await src.removeEntry(name, { recursive: true });
  },
  removeDir: async (dir) => {
    const parts = check(dir);
    const d = await dirAt(parts.slice(0, -1), false);
    await d?.removeEntry(parts[parts.length - 1], { recursive: true }).catch((e) => {
      if (!notFound(e)) throw e;
    });
  },
  mkdir: async (dir) => {
    await dirAt(check(dir), true);
  },
};

async function entryIn(d: DirHandle, name: string): Promise<FileHandle | DirHandle | null> {
  for await (const h of d.values()) if (h.name === name) return h;
  return null;
}

async function copyInto(h: FileHandle | DirHandle, dst: DirHandle, name: string): Promise<void> {
  if (h.kind === "file") {
    const w = await (await dst.getFileHandle(name, { create: true })).createWritable();
    await w.write(await h.getFile());
    await w.close();
    return;
  }
  const d = await dst.getDirectoryHandle(name, { create: true });
  for await (const c of h.values()) await copyInto(c, d, c.name);
}

// ---------------------------------------------------------------- the mode in use

/** What the static build remembers, as one record so it changes all at once. `mode` null: signed out (the folder
 *  stays remembered for a quick way back). */
type Saved = { mode: StaticMode | null; root: DirHandle | null };

async function loadSaved(): Promise<Saved> {
  const saved = await getSetting<Saved>("location");
  if (saved) return saved;
  // until 2026-11-29: "backend" ("folder" | "github" | the removed "browser"), "root" and "synced" on their own
  const [backend, root, synced] = await Promise.all(
    ["backend", "root", "synced"].map((k) => getSetting<unknown>(k)),
  );
  const mode =
    backend === "github"
      ? "github"
      : backend === "folder"
        ? synced
          ? "folder-github"
          : "folder"
        : null;
  return { mode, root: (root as DirHandle | undefined) ?? null };
}

async function remember(s: Saved) {
  await setSetting("location", s);
  await Promise.all(["backend", "root", "synced"].map(dropSetting));
}

let mode: Mode | null = null;
let loaded = false;
async function current(): Promise<Mode | null> {
  if (loaded) return mode;
  if (!STATIC) {
    loaded = true;
    return (mode = "server");
  }
  const saved = await loadSaved();
  rootDir = saved.root;
  loaded = true;
  return (mode = saved.mode && !(await problemWith(saved.mode, rootDir)) ? saved.mode : null);
}

/** Why a mode can't be used with this folder (null: it can). Cheap checks only: see `enterMode` for the clone. */
async function problemWith(m: StaticMode, d: DirHandle | null): Promise<string | null> {
  if (m !== "github") {
    if (!folderSupported)
      return "This browser can't open folders: use Chrome, Edge or another Chromium browser.";
    if (!d) return "Pick a folder first.";
  }
  if (m !== "folder" && !(await getConfig())) return "Connect to GitHub first.";
  return null;
}

const stores: Record<Mode, Store> = { server, folder, "folder-github": folder, github };
const inFolder = (m: Mode | null) => !!m && stores[m] === folder;

async function store(): Promise<Store> {
  const m = await current();
  if (!m) throw new NeedsPermission();
  if (inFolder(m) && (!rootDir || !(await permitted(rootDir)))) throw new NeedsPermission();
  return stores[m];
}

/** The picked folder's handle while it's in use (for git in the browser). */
export async function folderRoot(): Promise<DirHandle> {
  if (!inFolder(await current()) || !rootDir) throw new NeedsPermission();
  return rootDir;
}

// ---------------------------------------------------------------- watching writes (git status in the browser)

const touchListeners = new Set<(paths: string[]) => void>();
/** Called with the paths (files or folders) the tools wrote, deleted or moved in a picked folder. */
export function onTouched(fn: (paths: string[]) => void) {
  touchListeners.add(fn);
  return () => {
    touchListeners.delete(fn);
  };
}
const writeListeners = new Set<(paths: string[]) => void>();
/** Like `onTouched`, in every mode (not only a picked folder): for caches of file contents (textCache.ts). */
export function onWritten(fn: (paths: string[]) => void) {
  writeListeners.add(fn);
  return () => {
    writeListeners.delete(fn);
  };
}
function touched(...paths: string[]) {
  for (const fn of writeListeners) fn(paths);
  if (inFolder(mode)) for (const fn of touchListeners) fn(paths);
}
async function touching<T>(paths: string[], p: Promise<T>): Promise<T> {
  try {
    return await p;
  } finally {
    touched(...paths);
  }
}

/** Text of a file and when it last changed; null if it doesn't exist. */
export const readFile = async (path: string) => (await store()).read(path);
export const readBytes = async (path: string) => (await store()).readBytes(path);
export const readText = async (path: string) => (await readFile(path))?.text ?? null;
export async function readJson<T>(path: string): Promise<T | null> {
  const t = await readText(path);
  return t === null ? null : JSON.parse(t);
}
/** Writes (creating folders as needed) and returns the file's new change time. */
export const writeText = async (path: string, text: string) =>
  touching([path], (await store()).write(path, text));
/** How every tool writes JSON: two-space indent, a newline at the end (small git diffs). */
export const jsonText = (data: unknown) => `${JSON.stringify(data, null, 2)}\n`;
export const removeFile = async (path: string) => touching([path], (await store()).remove(path));
/** Entries of a folder; empty if it doesn't exist. */
export const listDir = async (dir: string) => (await store()).list(dir);
export const statFile = async (path: string) => (await store()).stat(path);
/** Move or rename a file or folder (with everything in it, any file type). Fails if `to` exists. */
export const movePath = async (from: string, to: string) =>
  touching([from, to], (await store()).move(from, to));
export const removeDir = async (dir: string) => touching([dir], (await store()).removeDir(dir));
export const makeDir = async (dir: string) => (await store()).mkdir(dir);

/** Every file under `dir` (full paths), not looking into dot-folders and dot-files (.git, .obsidian) below it, nor
 *  into the folders `skip` says. On the dev server one request, elsewhere all folders at once. */
export const walkFiles = async (dir = "", skip: (path: string) => boolean = () => false) =>
  // sorted like the dev server's walk, so every backend gives the same order (the first of two same names wins)
  (await walkIn(await store(), dir, skip)).sort();

async function walkIn(s: Store, dir: string, skip: (path: string) => boolean): Promise<string[]> {
  if (s.walk) {
    // the folders a file is in, below `dir`: none of them may be skipped
    const inSkipped = (f: string) => {
      const parts = f
        .slice(dir ? dir.length + 1 : 0)
        .split("/")
        .slice(0, -1);
      return parts.some((_, i) => skip(joinPath(dir, ...parts.slice(0, i + 1))));
    };
    return (await s.walk(dir)).filter((f) => !inSkipped(f));
  }
  // a folder that can't be read is skipped instead of failing the whole walk
  const entries = await s.list(dir).catch(() => []);
  const nested = await Promise.all(
    entries
      .filter((e) => !e.name.startsWith("."))
      .map(async (e) => {
        const p = joinPath(dir, e.name);
        return e.kind === "file" ? [p] : skip(p) ? [] : walkIn(s, p, skip);
      }),
  );
  return nested.flat();
}

const NOT_HERE = "The files aren't on this computer.";
/** Every file under `dir` (see `Store.files`); not in the "GitHub only" mode. */
export async function localFiles(dir: string) {
  const s = await store();
  if (!s.files) throw new Error(NOT_HERE);
  return s.files(dir);
}
/** Like `writeText` for any kind of file; not in the "GitHub only" mode. */
export async function writeBytes(path: string, data: Blob) {
  const s = await store();
  if (!s.writeBytes) throw new Error(NOT_HERE);
  await touching([path], s.writeBytes(path, data));
}

/** Files directly in `dir` with the given extension, as full paths. */
export async function listFiles(dir: string, ext: string) {
  return (await listDir(dir))
    .filter((e) => e.kind === "file" && e.name.endsWith(ext))
    .map((e) => joinPath(dir, e.name))
    .sort();
}

export async function getLocation(): Promise<Location> {
  const m = await current();
  if (m === "server") {
    const root = (await api<{ root: string }>("GET", "/api/config")).root;
    return {
      mode: m,
      label: root,
      ready: true,
      picked: true,
      name: root.split(/[\\/]/).findLast(Boolean),
    };
  }
  if (m === "github")
    return {
      mode: m,
      label: `GitHub: ${REPO.owner}/${REPO.repo}`,
      ready: true,
      picked: true,
      name: REPO.repo,
    };
  if (!m || !rootDir)
    return { mode: "folder", label: "Nothing set up yet", ready: false, picked: false };
  return {
    mode: m,
    label: `Folder: ${rootDir.name}${m === "folder-github" ? " + GitHub" : ""}`,
    ready: await permitted(rootDir),
    picked: true,
    name: rootDir.name,
  };
}

/** Ask again for access to the remembered folder. Must run from a click. */
export async function reconnectFolder() {
  if (!rootDir || (await rootDir.requestPermission({ mode: "readwrite" })) !== "granted")
    throw new Error("Permission was not given.");
}

// ---------------------------------------------------------------- changing the location

let version = 0;
/** Counts changes of the location (another folder, mode or repository). A tool's data read for an older one is
 *  stale; one read for this one stays good while another tool is open (its poll picks up outside changes). */
export const locationVersion = () => version;

/** Every file under `.game-tools/`, recursively. */
const toolFiles = (s: Store) => walkIn(s, TOOLS_DIR, () => false).catch(() => [] as string[]);

/** Run `change`, then bring the tools' data along if the new place has none yet. Returns how many files were copied. */
async function moveData(change: () => Promise<void>): Promise<number> {
  const from = await store().catch(() => null);
  const files: [string, string][] = [];
  if (from)
    for (const p of await toolFiles(from)) {
      const f = await from.read(p);
      if (f) files.push([p, f.text]);
    }
  // a change that fails partway may still have moved things: data read before it counts as stale either way
  try {
    await change();
  } finally {
    version++;
  }
  const to = await store();
  if (!files.length || (await toolFiles(to)).length) return 0;
  for (const [p, text] of files) await to.write(p, text);
  return files.length;
}

/** Opens the native folder dialog on the machine running `pnpm dev`; null if it was closed. */
export const pickServerRoot = async () =>
  (await api<{ root: string | null }>("POST", "/api/pick-folder")).root;

/** Point the dev server at another folder. Returns the folder and how many tool files were copied there. */
export async function setServerRoot(root: string) {
  let chosen = root;
  const copied = await moveData(async () => {
    chosen = (await api<{ root: string }>("POST", "/api/config", { root })).root;
  });
  return { label: chosen, copied };
}

/** The folder picked last time and whether the browser still lets the app use it, for the login screen. */
export async function rememberedFolder(): Promise<{
  handle: DirHandle;
  permitted: boolean;
} | null> {
  await current();
  return rootDir ? { handle: rootDir, permitted: await permitted(rootDir) } : null;
}

/** Open the browser's folder dialog (must run from a click). Null if it was closed. The folder isn't used yet: see
 *  `enterMode`. */
export async function pickFolder(): Promise<DirHandle | null> {
  try {
    return await (window as unknown as { showDirectoryPicker: DirPicker }).showDirectoryPicker({
      id: "game-tools-root",
      mode: "readwrite",
    });
  } catch (e) {
    if (errName(e) === "AbortError") return null; // picker closed
    throw e;
  }
}

/** Use a mode of the static build: the folder modes with `picked` (a synced one must be a clone of the game repo),
 *  GitHub only with the remembered folder kept for later. The GitHub modes need GitHub connected first. */
export async function enterMode(m: StaticMode, picked?: DirHandle) {
  const d = m === "github" ? rootDir : (picked ?? null);
  const problem = await problemWith(m, d);
  if (problem) throw new Error(problem);
  if (m === "folder-github") await checkClone(d!);
  rootDir = d;
  mode = m;
  loaded = true;
  version++;
  await remember({ mode: m, root: d });
  await importOldBrowserData(await idb(), {
    exists: async (p) => (await statFile(p)) !== null,
    write: writeText,
  });
}

/** Back to the login screen (the folder and token stay remembered for a quick way back). */
export async function signOut() {
  await current();
  await remember({ mode: null, root: rootDir });
  location.reload();
}
