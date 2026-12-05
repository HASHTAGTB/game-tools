import { Buffer } from "buffer";
import type { DirHandle, FileHandle } from "../workspace";

/** A Node-like `fs.promises` over a folder picked with the File System Access API, for isomorphic-git (which needs
 *  `readFile`, `writeFile`, `mkdir`, `rmdir`, `unlink`, `stat`, `lstat`, `readdir`, `readlink`, `symlink`).
 *  Paths are absolute from the picked folder ("/.git/HEAD"). Errors carry Node's codes (ENOENT, EEXIST, ENOTDIR,
 *  ENOTEMPTY), which isomorphic-git checks. The same object also serves the sync's own reads and writes of the
 *  working folder (`file`, `bytes`, `put`, `entries`). */

// isomorphic-git uses Node's Buffer; the browser has none
(globalThis as { Buffer?: unknown }).Buffer ??= Buffer;

type Code = "ENOENT" | "EEXIST" | "ENOTDIR" | "ENOTEMPTY" | "EISDIR" | "ENOSYS";
const fail = (code: Code, path: string) => Object.assign(new Error(`${code}: ${path}`), { code });
const name = (e: unknown) => (e instanceof DOMException || e instanceof Error ? e.name : "");

const splitPath = (path: string) => path.split("/").filter((p) => p && p !== ".");

type Stats = {
  type: "file" | "dir";
  mode: number;
  size: number;
  ino: number;
  uid: number;
  gid: number;
  dev: number;
  mtimeMs: number;
  ctimeMs: number;
  isFile(): boolean;
  isDirectory(): boolean;
  isSymbolicLink(): boolean;
};

function stats(type: "file" | "dir", size: number, mtimeMs: number): Stats {
  return {
    type,
    mode: type === "file" ? 0o100644 : 0o40000,
    size,
    ino: 0,
    uid: 0,
    gid: 0,
    dev: 0,
    mtimeMs,
    ctimeMs: mtimeMs,
    isFile: () => type === "file",
    isDirectory: () => type === "dir",
    isSymbolicLink: () => false,
  };
}

export function folderFs(root: DirHandle) {
  /** Folder handles by path ("" = root): looking a deep path up again for every object read is slow. */
  const dirs = new Map<string, DirHandle>([["", root]]);
  const forget = (path: string) => {
    for (const k of dirs.keys()) if (k === path || k.startsWith(`${path}/`)) dirs.delete(k);
  };

  async function dir(parts: string[], path: string, create = false): Promise<DirHandle> {
    const key = parts.join("/");
    const hit = dirs.get(key);
    if (hit) return hit;
    const parent = await dir(parts.slice(0, -1), path, create);
    const last = parts[parts.length - 1];
    try {
      // Chrome checks every `create: true` against its blocklist, which forbids it inside `.git` (and for `.git`
      // itself) even when the folder is already there: ask to create only what is missing
      const d = await parent.getDirectoryHandle(last).catch((e: unknown) => {
        if (create && name(e) === "NotFoundError")
          return parent.getDirectoryHandle(last, { create });
        throw e;
      });
      dirs.set(key, d);
      return d;
    } catch (e) {
      if (name(e) === "TypeMismatchError") throw fail("ENOTDIR", path);
      if (name(e) === "NotFoundError") throw fail("ENOENT", path);
      throw e;
    }
  }

  async function fileHandle(path: string, create = false): Promise<FileHandle> {
    const parts = splitPath(path);
    if (!parts.length) throw fail("EISDIR", path);
    const d = await dir(parts.slice(0, -1), path);
    try {
      return await d.getFileHandle(parts[parts.length - 1], { create });
    } catch (e) {
      if (name(e) === "TypeMismatchError") throw fail("EISDIR", path);
      if (name(e) === "NotFoundError") throw fail("ENOENT", path);
      throw e;
    }
  }

  async function stat(path: string): Promise<Stats> {
    const parts = splitPath(path);
    if (!parts.length) return stats("dir", 0, 0);
    const parent = await dir(parts.slice(0, -1), path);
    const last = parts[parts.length - 1];
    try {
      const f = await (await parent.getFileHandle(last)).getFile();
      return stats("file", f.size, f.lastModified);
    } catch (e) {
      if (name(e) === "NotFoundError") throw fail("ENOENT", path);
      if (name(e) !== "TypeMismatchError") throw e;
    }
    await dir(parts, path);
    return stats("dir", 0, 0);
  }

  async function write(path: string, data: string | Uint8Array) {
    const h = await fileHandle(path, true);
    const w = await h.createWritable();
    await w.write(typeof data === "string" ? data : (data as Uint8Array<ArrayBuffer>));
    await w.close();
  }

  const promises = {
    async readFile(path: string, opts?: string | { encoding?: string }) {
      const f = await (await fileHandle(path)).getFile();
      const enc = typeof opts === "string" ? opts : opts?.encoding;
      return enc ? f.text() : Buffer.from(await f.arrayBuffer());
    },
    async writeFile(path: string, data: string | Uint8Array) {
      await write(path, data);
    },
    async mkdir(path: string) {
      const parts = splitPath(path);
      const parent = await dir(parts.slice(0, -1), path);
      const last = parts[parts.length - 1];
      for await (const h of parent.values()) if (h.name === last) throw fail("EEXIST", path);
      dirs.set(parts.join("/"), await parent.getDirectoryHandle(last, { create: true }));
    },
    async rmdir(path: string) {
      const parts = splitPath(path);
      const parent = await dir(parts.slice(0, -1), path);
      try {
        await parent.removeEntry(parts[parts.length - 1]);
      } catch (e) {
        if (name(e) === "NotFoundError") throw fail("ENOENT", path);
        if (name(e) === "InvalidModificationError") throw fail("ENOTEMPTY", path);
        throw e;
      }
      forget(parts.join("/"));
    },
    async unlink(path: string) {
      const parts = splitPath(path);
      const parent = await dir(parts.slice(0, -1), path);
      try {
        await parent.removeEntry(parts[parts.length - 1]);
      } catch (e) {
        if (name(e) === "NotFoundError") throw fail("ENOENT", path);
        throw e;
      }
    },
    stat,
    lstat: stat,
    async readdir(path: string) {
      const d = await dir(splitPath(path), path);
      const out: string[] = [];
      for await (const h of d.values()) out.push(h.name);
      return out;
    },
    readlink(path: string): Promise<never> {
      return Promise.reject(fail("ENOSYS", path));
    },
    symlink(_target: string, path: string): Promise<never> {
      return Promise.reject(fail("ENOSYS", path));
    },
  };

  return {
    /** For isomorphic-git: `{ fs, dir: "/" }`. */
    fs: { promises },
    /** A file (bytes, size, change time), null if there is none. */
    async file(path: string): Promise<File | null> {
      try {
        return await (await fileHandle(path)).getFile();
      } catch (e) {
        if ((e as { code?: string }).code) return null;
        throw e;
      }
    },
    async bytes(path: string): Promise<Uint8Array | null> {
      const f = await this.file(path);
      return f ? new Uint8Array(await f.arrayBuffer()) : null;
    },
    /** Write a file, making its folders. Returns it as written (for its change time). */
    async put(path: string, data: string | Uint8Array): Promise<File> {
      const parts = splitPath(path);
      await dir(parts.slice(0, -1), path, true);
      await write(path, data);
      return (await this.file(path))!;
    },
    /** Delete a file, and the folders that are left empty by it (git has no empty folders). */
    async remove(path: string) {
      const parts = splitPath(path);
      await promises.unlink(path).catch((e) => {
        if (e.code !== "ENOENT" && e.code !== "ENOTDIR") throw e;
      });
      for (let i = parts.length - 1; i > 0; i--) {
        const p = parts.slice(0, i).join("/");
        if ((await promises.readdir(p).catch(() => ["?"])).length) break;
        await promises.rmdir(p).catch(() => {});
      }
    },
    /** A folder's entries with their kind; empty if it doesn't exist. */
    async entries(path: string): Promise<{ name: string; kind: "file" | "directory" }[]> {
      const d = await dir(splitPath(path), path).catch(() => null);
      const out: { name: string; kind: "file" | "directory" }[] = [];
      if (d) for await (const h of d.values()) out.push({ name: h.name, kind: h.kind });
      return out;
    },
  };
}

export type FolderFs = ReturnType<typeof folderFs>;
