import { Inflate } from "pako";
import type { Remote } from "../githubApi";
import { basic, viaProxy } from "./lfs";

/** Many blobs from GitHub in ONE request: git's own fetch (protocol v2, through the proxy) asking for the blobs by
 *  their sha, answered with a packfile. GitHub-only mode reads files one REST call each otherwise, and a picker full
 *  of thumbnails is hundreds of them: slow, and fast scrolling ran into GitHub's per-minute limit.
 *  https://git-scm.com/docs/protocol-v2#_fetch, https://git-scm.com/docs/gitformat-pack */

const enc = new TextEncoder();
const dec = new TextDecoder();
const pkt = (s: string) => `${(s.length + 4).toString(16).padStart(4, "0")}${s}`;

/** The blobs `shas` stands for, by sha. Blobs GitHub didn't send are left out. */
export async function fetchBlobs(remote: Remote, shas: string[]): Promise<Map<string, Uint8Array>> {
  const body = [
    pkt("command=fetch\n"),
    pkt("object-format=sha1\n"),
    "0001",
    pkt("no-progress\n"),
    pkt("ofs-delta\n"),
    ...shas.map((s) => pkt(`want ${s}\n`)),
    pkt("done\n"),
    "0000",
  ].join("");
  const res = await fetch(viaProxy(`${remote.url}/git-upload-pack`), {
    method: "POST",
    headers: {
      "Content-Type": "application/x-git-upload-pack-request",
      Accept: "application/x-git-upload-pack-result",
      "Git-Protocol": "version=2",
      Authorization: basic(remote.token),
    },
    body,
  });
  if (!res.ok) throw new Error(`GitHub refused the fetch (${res.status} ${res.statusText}).`);
  return readPack(packOf(new Uint8Array(await res.arrayBuffer())));
}

// ---------------------------------------------------------------- the answer

/** The answer's pkt-lines, each with its length (0000 flush, 0001 delim, 0002 end carry no data). */
function* pktLines(b: Uint8Array) {
  for (let at = 0; at + 4 <= b.length;) {
    const len = parseInt(dec.decode(b.subarray(at, at + 4)), 16);
    if (!(len >= 0)) throw new Error("GitHub's fetch answer couldn't be read.");
    yield { len, line: b.subarray(at + 4, Math.max(at + 4, at + len)) };
    at += Math.max(4, len);
  }
}

/** The packfile out of the answer: the "packfile" section's band 1 (2 is progress, 3 an error). Sections before it
 *  (acknowledgments, …) are skipped. */
function packOf(b: Uint8Array): Uint8Array {
  const lines = pktLines(b);
  for (const { len, line } of lines) {
    if (len < 4) continue;
    const text = dec.decode(line).trimEnd();
    if (text.startsWith("ERR ")) throw new Error(`GitHub: ${text.slice(4)}`);
    if (text === "packfile") return concat(bandOne(lines));
  }
  throw new Error("GitHub's fetch answer has no packfile.");
}

function* bandOne(lines: Iterable<{ len: number; line: Uint8Array }>) {
  for (const { len, line } of lines) {
    if (len === 0) return;
    if (line[0] === 1) yield line.subarray(1);
    if (line[0] === 3) throw new Error(`GitHub: ${dec.decode(line.subarray(1)).trim()}`);
  }
}

function concat(parts: Iterable<Uint8Array>) {
  const all = [...parts];
  const out = new Uint8Array(all.reduce((n, p) => n + p.length, 0));
  let o = 0;
  for (const p of all) {
    out.set(p, o);
    o += p.length;
  }
  return out;
}

// ---------------------------------------------------------------- the packfile

const TYPES: Record<number, string> = { 1: "commit", 2: "tree", 3: "blob", 4: "tag" };
const BLOB = 3;
const OFS_DELTA = 6;
const REF_DELTA = 7;

/** An object as the pack holds it: whole, or a delta against `base` (its offset in the pack, or its sha). */
type Entry = { type: number; data: Uint8Array; base?: number | string };
type Full = { type: number; data: Uint8Array };

const hex = (b: ArrayBuffer | Uint8Array) =>
  Array.from(new Uint8Array(b), (x) => x.toString(16).padStart(2, "0")).join("");

async function objectSha(type: number, data: Uint8Array) {
  const head = enc.encode(`${TYPES[type]} ${data.length}\0`);
  const all = new Uint8Array(head.length + data.length);
  all.set(head);
  all.set(data, head.length);
  return hex(await crypto.subtle.digest("SHA-1", all));
}

/** Reading bytes in order. */
class Bytes {
  at: number;
  constructor(
    readonly b: Uint8Array,
    at = 0,
  ) {
    this.at = at;
  }
  get done() {
    return this.at >= this.b.length;
  }
  next() {
    return this.b[this.at++];
  }
  take(n: number) {
    return this.b.subarray(this.at, (this.at += n));
  }
  /** A little-endian base-128 number (delta sizes). */
  varint() {
    let n = 0,
      shift = 1,
      c: number;
    do {
      c = this.next();
      n += (c & 0x7f) * shift;
      shift *= 128;
    } while (c & 0x80);
    return n;
  }
  /** `count` little-endian bytes, each only if its bit in `mask` is set (delta copy ops). */
  sparse(mask: number, count: number) {
    let n = 0;
    for (let i = 0; i < count; i++) if (mask & (1 << i)) n += this.next() * 2 ** (8 * i);
    return n;
  }
}

/** One object's header and compressed data, starting at `r.at`. */
function readEntry(r: Bytes): Entry {
  const start = r.at;
  let c = r.next();
  const type = (c >> 4) & 7;
  while (c & 0x80) c = r.next(); // the size: inflating tells it anyway
  const base =
    type === OFS_DELTA ? start - ofsDelta(r) : type === REF_DELTA ? hex(r.take(20)) : undefined;
  const inf = new Inflate();
  inf.push(r.b.subarray(r.at), true);
  if (inf.err) throw new Error(`GitHub's packfile is damaged (${inf.msg}).`);
  // where the next object starts: pako's stream (not in its types) says how much input it left over
  r.at = r.b.length - (inf as Inflate & { strm: { avail_in: number } }).strm.avail_in;
  return { type, data: inf.result as Uint8Array, base };
}

/** How far back an ofs-delta's base starts (git's own big-endian base-128, +1 per extra byte). */
function ofsDelta(r: Bytes) {
  let c = r.next();
  let ofs = c & 0x7f;
  while (c & 0x80) {
    c = r.next();
    ofs = (ofs + 1) * 128 + (c & 0x7f);
  }
  return ofs;
}

/** Every blob in the pack, by sha (deltas applied). */
async function readPack(p: Uint8Array): Promise<Map<string, Uint8Array>> {
  if (dec.decode(p.subarray(0, 4)) !== "PACK")
    throw new Error("GitHub's packfile couldn't be read.");
  const count = new DataView(p.buffer, p.byteOffset, p.byteLength).getUint32(8);
  const r = new Bytes(p, 12);
  const entries = new Map<number, Entry>();
  for (let i = 0; i < count; i++) entries.set(r.at, readEntry(r));

  // ref-deltas name their base by sha: hash the whole objects first
  const bySha = new Map<string, Full>();
  for (const e of entries.values())
    if (e.base === undefined) bySha.set(await objectSha(e.type, e.data), e);
  const full = new Map<number, Full>();
  const resolve = (start: number): Full => {
    const known = full.get(start);
    if (known) return known;
    const e = entries.get(start)!;
    const b =
      e.base === undefined
        ? null
        : typeof e.base === "number"
          ? resolve(e.base)
          : bySha.get(e.base);
    if (b === undefined) throw new Error("GitHub's packfile refers to an object it doesn't hold.");
    const f = b ? { type: b.type, data: applyDelta(b.data, e.data) } : e;
    full.set(start, f);
    return f;
  };
  const out = new Map<string, Uint8Array>();
  for (const start of entries.keys()) {
    const f = resolve(start);
    if (f.type === BLOB) out.set(await objectSha(f.type, f.data), f.data);
  }
  return out;
}

/** A delta: copy ranges of `base` (high bit set) and insert new bytes (1–127 of them). */
function applyDelta(base: Uint8Array, delta: Uint8Array): Uint8Array {
  const d = new Bytes(delta);
  if (d.varint() !== base.length)
    throw new Error("A delta in GitHub's packfile doesn't fit its base.");
  const out = new Uint8Array(d.varint());
  let o = 0;
  while (!d.done) {
    const op = d.next();
    if (!op) throw new Error("GitHub's packfile has a broken delta.");
    const piece = op & 0x80 ? copyOf(base, d.sparse(op, 4), d.sparse(op >> 4, 3)) : d.take(op);
    out.set(piece, o);
    o += piece.length;
  }
  return out;
}

const copyOf = (base: Uint8Array, off: number, len: number) =>
  base.subarray(off, off + (len || 0x10000));
