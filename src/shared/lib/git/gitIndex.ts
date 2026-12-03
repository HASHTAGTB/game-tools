/** Git's index file (`.git/index`): what git thinks is staged, with each file's size and change time so `git status`
 *  needn't read unchanged files. The sync keeps it up to date, so git on the command line, GitHub Desktop and the
 *  browser all agree on what changed.
 *
 *  Reads versions 2, 3 and 4, always writes version 2 (git takes any). Extensions are dropped on writing (git rebuilds
 *  the caches they hold), except the ones without which the entries mean something else (split or sparse index):
 *  those refuse. https://git-scm.com/docs/index-format */

export type IndexEntry = {
  path: string;
  ctimeS: number;
  ctimeNs: number;
  mtimeS: number;
  mtimeNs: number;
  dev: number;
  ino: number;
  mode: number;
  uid: number;
  gid: number;
  size: number;
  oid: string;
  /** 0 normally; 1–3 while a merge conflict is unresolved. */
  stage: number;
  /** The top flag bits other than stage and name length (assume-valid). */
  flags: number;
  /** Version 3's extra flags (skip-worktree, intent-to-add); 0 if none. */
  extFlags: number;
};

const hex = (b: Uint8Array) => [...b].map((x) => x.toString(16).padStart(2, "0")).join("");
const unhex = (s: string) => Uint8Array.from(s.match(/../g)!, (h) => parseInt(h, 16));

/** A version 4 path: it drops N bytes from the end of the one before (`prev`), then adds the rest up to a NUL. N is
 *  git's varint: 7 bits a byte, each continuation adds one. Returns the path and where the entry ends. */
function v4Name(buf: Uint8Array, at: number, prev: Uint8Array): [Uint8Array, number] {
  let b = buf[at++],
    n = b & 0x7f;
  while (b & 0x80) {
    b = buf[at++];
    n = ((n + 1) << 7) | (b & 0x7f);
  }
  const end = buf.indexOf(0, at);
  const suffix = buf.subarray(at, end);
  const name = new Uint8Array(prev.length - n + suffix.length);
  name.set(prev.subarray(0, prev.length - n));
  name.set(suffix, prev.length - n);
  return [name, end + 1];
}

/** A path up to its NUL, in versions 2 and 3; entries are padded with 1–8 NULs to a multiple of 8 bytes. */
function paddedName(buf: Uint8Array, at: number, start: number): [Uint8Array, number] {
  const name = buf.subarray(at, buf.indexOf(0, at));
  return [name, start + ((at - start + name.length + 8) & ~7)];
}

/** The header's version (2 to 4: what the browser can read). */
function indexVersion(buf: Uint8Array, v: DataView) {
  if (String.fromCharCode(...buf.subarray(0, 4)) !== "DIRC")
    throw new Error("The folder's .git/index isn't a git index.");
  const version = v.getUint32(4);
  if (version < 2 || version > 4)
    throw new Error(
      `The folder's .git/index has version ${version}, which the browser can't read.`,
    );
  return version;
}

/** The extensions up to the closing hash: stops at the ones the browser can't keep up to date. */
function checkExtensions(buf: Uint8Array, v: DataView, at: number) {
  while (at + 8 <= buf.length - 20) {
    const sig = String.fromCharCode(...buf.subarray(at, at + 4));
    if (sig === "link")
      throw new Error(
        "The folder uses git's split index, which the browser can't update. Run: git update-index --no-split-index",
      );
    if (sig === "sdir")
      throw new Error("The folder uses git's sparse index, which the browser can't update.");
    at += 8 + v.getUint32(at + 4);
  }
}

export function parseIndex(buf: Uint8Array | null): IndexEntry[] {
  if (!buf || buf.length < 12) return [];
  const v = new DataView(buf.buffer, buf.byteOffset, buf.byteLength);
  const version = indexVersion(buf, v);
  const count = v.getUint32(8);
  const dec = new TextDecoder();
  const out: IndexEntry[] = [];
  let at = 12;
  let prev: Uint8Array = new Uint8Array(0);
  for (let i = 0; i < count; i++) {
    const start = at;
    const u = (k: number) => v.getUint32(start + k * 4);
    const f = v.getUint16(start + 60);
    at = start + 62;
    const extended = version >= 3 && (f & 0x4000) !== 0;
    const extFlags = extended ? v.getUint16(at) : 0;
    if (extended) at += 2;
    const [name, next] = version === 4 ? v4Name(buf, at, prev) : paddedName(buf, at, start);
    at = next;
    prev = name;
    out.push({
      path: dec.decode(name),
      ctimeS: u(0),
      ctimeNs: u(1),
      mtimeS: u(2),
      mtimeNs: u(3),
      dev: u(4),
      ino: u(5),
      mode: u(6),
      uid: u(7),
      gid: u(8),
      size: u(9),
      oid: hex(buf.subarray(start + 40, start + 60)),
      stage: (f >> 12) & 3,
      flags: f & 0x8000,
      extFlags,
    });
  }
  checkExtensions(buf, v, at);
  return out;
}

/** Git sorts entries by path bytes, then stage. */
const enc = new TextEncoder();
function compare(a: { bytes: Uint8Array; stage: number }, b: { bytes: Uint8Array; stage: number }) {
  const n = Math.min(a.bytes.length, b.bytes.length);
  for (let i = 0; i < n; i++) if (a.bytes[i] !== b.bytes[i]) return a.bytes[i] - b.bytes[i];
  return a.bytes.length - b.bytes.length || a.stage - b.stage;
}

export async function serializeIndex(entries: IndexEntry[]): Promise<Uint8Array> {
  const rows = entries.map((e) => ({ e, bytes: enc.encode(e.path), stage: e.stage })).sort(compare);
  const ext = rows.some((r) => r.e.extFlags);
  const size =
    12 + rows.reduce((n, r) => n + ((62 + (r.e.extFlags ? 2 : 0) + r.bytes.length + 8) & ~7), 0);
  const buf = new Uint8Array(size + 20);
  const v = new DataView(buf.buffer);
  buf.set(enc.encode("DIRC"));
  v.setUint32(4, ext ? 3 : 2);
  v.setUint32(8, rows.length);
  let at = 12;
  for (const { e, bytes } of rows) {
    const start = at;
    [e.ctimeS, e.ctimeNs, e.mtimeS, e.mtimeNs, e.dev, e.ino, e.mode, e.uid, e.gid, e.size].forEach(
      (x, k) => v.setUint32(start + k * 4, x >>> 0),
    );
    buf.set(unhex(e.oid), start + 40);
    v.setUint16(
      start + 60,
      (e.flags & 0x8000) |
        (e.extFlags ? 0x4000 : 0) |
        ((e.stage & 3) << 12) |
        Math.min(bytes.length, 0xfff),
    );
    at = start + 62;
    if (e.extFlags) {
      v.setUint16(at, e.extFlags);
      at += 2;
    }
    buf.set(bytes, at);
    at = start + ((at - start + bytes.length + 8) & ~7);
  }
  buf.set(new Uint8Array(await crypto.subtle.digest("SHA-1", buf.subarray(0, size))), size);
  return buf;
}

/** An entry for `path` as just written to disk (`file`) with blob `oid`. */
export function entryFor(
  path: string,
  oid: string,
  mode: number,
  file: { size: number; lastModified: number } | null,
): IndexEntry {
  const ms = file?.lastModified ?? 0;
  const s = Math.floor(ms / 1000),
    ns = (ms % 1000) * 1e6;
  return {
    path,
    oid,
    mode,
    stage: 0,
    flags: 0,
    extFlags: 0,
    ctimeS: s,
    ctimeNs: ns,
    mtimeS: s,
    mtimeNs: ns,
    dev: 0,
    ino: 0,
    uid: 0,
    gid: 0,
    // a file not written here gets size 0, so git (and the next status) looks at its content again
    size: file ? file.size >>> 0 : 0,
  };
}

/** Whether a file on disk still has the size and change time the index noted (then its content is the entry's). */
export function statMatches(e: IndexEntry, file: { size: number; lastModified: number }) {
  const ms = file.lastModified;
  return (
    e.size === file.size >>> 0 &&
    e.size !== 0 &&
    e.mtimeS === Math.floor(ms / 1000) &&
    Math.floor(e.mtimeNs / 1e6) === ms % 1000
  );
}
