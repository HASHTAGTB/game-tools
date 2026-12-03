/** What every way of keeping the vault in git agrees on, so GitHub only (github.ts), the synced folder (sync.ts)
 *  and the media readers (assetUrl.ts) can't drift apart: blob ids, Git LFS pointers, and which files are text. */

/** Text files are compared line by line in the Changes view; anything else (images, sounds) only shows whether it's
 *  there. */
export const isText = (path: string) =>
  /\.(md|rpy|json|txt|canvas|ya?ml|csv|py|gitignore|gitattributes)$/i.test(path);

const hex = (b: ArrayBuffer) =>
  [...new Uint8Array(b)].map((x) => x.toString(16).padStart(2, "0")).join("");
const enc = new TextEncoder();

/** Git's blob id for these bytes (or this text, as UTF-8). */
export async function blobSha(content: Uint8Array | string) {
  const b = typeof content === "string" ? enc.encode(content) : content;
  const head = enc.encode(`blob ${b.length}\0`);
  const all = new Uint8Array(head.length + b.length);
  all.set(head);
  all.set(b, head.length);
  return hex(await crypto.subtle.digest("SHA-1", all));
}

export const sha256 = async (b: Uint8Array) =>
  hex(await crypto.subtle.digest("SHA-256", b as Uint8Array<ArrayBuffer>));

// ---------------------------------------------------------------- Git LFS pointers

/** A media file in Git LFS: its content hash and size. In git it's a small pointer file standing for them. */
export type LfsObject = { oid: string; size: number };

const VERSION = "version https://git-lfs.github.com/spec/v1";
const MIN = 40,
  MAX = 1024;

export const pointerText = ({ oid, size }: LfsObject) =>
  `${VERSION}\noid sha256:${oid}\nsize ${size}\n`;

/** The object a pointer file stands for; null if the bytes aren't a pointer. */
export function parsePointer(b: Uint8Array): LfsObject | null {
  if (b.length > MAX || b.length < MIN) return null;
  const t = new TextDecoder().decode(b);
  if (!t.startsWith(VERSION)) return null;
  const oid = /^oid sha256:([0-9a-f]{64})$/m.exec(t)?.[1];
  const size = /^size (\d+)$/m.exec(t)?.[1];
  return oid && size ? { oid, size: Number(size) } : null;
}

/** `parsePointer` for a Blob, reading it only when it's small enough to be one. */
export const blobPointer = async (b: Blob) =>
  b.size > MAX || b.size < MIN ? null : parsePointer(new Uint8Array(await b.arrayBuffer()));

/** The pointer for a media file's bytes. */
export async function pointerFor(b: Uint8Array): Promise<{ obj: LfsObject; pointer: Uint8Array }> {
  const obj = { oid: await sha256(b), size: b.length };
  return { obj, pointer: enc.encode(pointerText(obj)) };
}
