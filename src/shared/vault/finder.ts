import { fuzzyMatch, nfc } from "@/shared/lib/fuzzy";
import type { FinderItem } from "@/shared/lib/finder";
import { browserPrefs } from "@/shared/lib/toolState";

/** The finder's pieces for the vault's files (Notes, Scenes): a file as a hit and the files opened lately (going to a
 *  place in one: jump.ts, loaded with a pick). The sources themselves are in app/search.ts. */

/** Where each vault tool keeps this browser's view of it (open folders, last file, recent files): store.ts. */
export const VIEW_KEYS = { notes: "notes-view-1", scenes: "scenes-view-2" } as const;

/** The files opened lately in the tool whose view is under `key`, latest first. */
export function recentFiles(key: string): string[] {
  return browserPrefs(key, (p) =>
    Array.isArray(p.recent) ? p.recent.filter((x) => typeof x === "string") : [],
  ).read();
}

/** A file as a finder item: its name (or `title`), its folder from inside `root`, the matched letters lit. Null if
 *  `q` doesn't match it (with no `q`, always an item). */
export function pathItem(
  path: string,
  q: string,
  pick: () => void,
  { root = "", title }: { root?: string; title?: string } = {},
): (FinderItem & { score: number }) | null {
  const inner = root && path.startsWith(`${root}/`) ? path.slice(root.length + 1) : path;
  // composed, like the text the marks point into (fuzzy.ts nfc)
  const shown = nfc(inner.replace(/\.(md|rpy)$/i, ""));
  const cut = shown.lastIndexOf("/");
  const folder = cut === -1 ? "" : shown.slice(0, cut);
  const name = title ? nfc(title) : shown.slice(cut + 1);
  const s = folder ? `${folder}/${name}` : name;
  const nameAt = folder ? folder.length + 1 : 0;
  const m = q.trim() ? fuzzyMatch(s, q, nameAt) : { score: 0, marks: [] };
  if (!m) return null;
  return {
    key: path,
    title: name,
    marks: m.marks.filter((i) => i >= nameAt).map((i) => i - nameAt),
    detail: folder || undefined,
    score: m.score,
    pick,
  };
}
