import { fold, nfc } from "./fuzzy";
import { locationVersion, onWritten, readText } from "./workspace";

/** The text of many files at once, for the finder's content search: read once, folded once (fuzzy.ts `fold`), kept
 *  until the tools write the file again or the data folder changes. A file is read again when its own last read is
 *  older than STALE, so changes made outside the app turn up the next time the finder opens (each tool's files on
 *  their own clock: a read of the scenes doesn't make the notes fresh). */

type Text = { text: string; low: string; at: number };

const STALE = 30_000;
const cache = new Map<string, Text>();
let forLoc = -1;

onWritten((paths) => {
  for (const p of paths)
    for (const k of cache.keys()) if (k === p || k.startsWith(`${p}/`)) cache.delete(k);
});

// composed, so `low` lines up with `text` (fuzzy.ts nfc)
const entry = (text: string): Text => ({
  text: nfc(text),
  low: fold(text),
  at: Date.now(),
});

/** Reads what isn't cached yet or was read too long ago, a few files at a time. */
export async function loadTexts(paths: string[]) {
  if (forLoc !== locationVersion()) {
    cache.clear();
    forLoc = locationVersion();
  }
  const now = Date.now();
  const queue = paths.filter((p) => {
    const c = cache.get(p);
    return !c || now - c.at >= STALE;
  });
  const worker = async () => {
    for (let p = queue.pop(); p !== undefined; p = queue.pop()) {
      const text = await readText(p).catch(() => null);
      if (text === null) cache.delete(p);
      else cache.set(p, entry(text));
    }
  };
  await Promise.all(Array.from({ length: 8 }, worker));
}

/** A file's text as last read; `live` (the open file's text in its editor) wins. */
export function textOf(path: string, live?: { path: string | null; text: string }): Text | null {
  if (live && live.path === path) {
    const c = cache.get(path);
    if (c?.text === nfc(live.text)) return c;
    const e = entry(live.text);
    cache.set(path, e);
    return e;
  }
  return cache.get(path) ?? null;
}
