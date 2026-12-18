import { isUnder } from "@/shared/lib/paths";
import { NOTES_DIR } from "@/shared/lib/places";
import { readFile, walkFiles, writeText } from "@/shared/lib/workspace";
import { indexFiles, renameLinkTarget, resolve } from "@/shared/vault/links";
import type { Dim } from "./dims";
import { readingOf, type Reading } from "./reader";

/** [[Links]] in notes that point at a page of the timeline: a character, a thread or a category's entry, by its name
 *  or one of its aliases (case doesn't matter). A character also answers to a full name that starts with its name
 *  ("Rin Takeda" → Rin) when nothing else is called that; `byFirstName` false leaves that out, so a vault note
 *  can be tried first ([[Rin Backstory]] is a note, not Rin). */

/** What a link's target names: without `#heading`, `^block` or `|shown text`. */
const nameIn = (target: string) => target.split(/[#^|]/)[0].trim().toLowerCase();

export function pageNamed(dims: Dim[], target: string, byFirstName = true): Reading | null {
  const want = nameIn(target);
  if (!want) return null;
  const called = (x: { name: string; aliases?: string[] }) =>
    [x.name, ...(x.aliases ?? [])].some((n) => n.trim().toLowerCase() === want);
  for (const d of dims) {
    const hit = d.items.find(called);
    if (hit) return readingOf(d.key, hit.id);
  }
  if (!byFirstName) return null;
  const first = want.split(/\s+/)[0];
  const char = dims
    .find((d) => d.key === "chars")
    ?.items.find((c) => c.name.toLowerCase() === first);
  return char ? readingOf("chars", char.id) : null;
}

// ---------------------------------------------------------------- a page renamed: links follow (state.ts relinkPage)

/** Renames links from `old` to `now` in the Timeline's notes (a draft's `notes`). How many changed. */
export function relinkNotes(notes: Record<string, string>, old: string, now: string) {
  let changed = 0;
  for (const [key, text] of Object.entries(notes)) {
    const next = renameLinkTarget(text, old, now);
    if (next === null) continue;
    notes[key] = next;
    changed++;
  }
  return changed;
}

/** Renames links from `old` to `now` in the vault's notes/. In Notes a file of that name comes first, so nothing
 *  changes if a note is called the old name (the links mean it) or the new one (`taken`: it would take them over). */
export async function relinkVault(old: string, now: string) {
  const md = (await walkFiles()).filter((p) => /\.md$/i.test(p));
  const idx = indexFiles(md);
  const taken = resolve(now, "", idx);
  if (taken || resolve(old, "", idx)) return { changed: 0, taken };
  const notes = md.filter((p) => isUnder(p, NOTES_DIR));
  const texts = await Promise.all(notes.map((p) => readFile(p).catch(() => null)));
  let changed = 0;
  for (const [i, p] of notes.entries()) {
    const next = texts[i] && renameLinkTarget(texts[i].text, old, now);
    if (!next) continue;
    await writeText(p, next);
    changed++;
  }
  return { changed, taken };
}
