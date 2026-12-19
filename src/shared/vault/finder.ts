import { fuzzyMatch, lineMatch, nfc, topHits, wordMatch } from "@/shared/lib/fuzzy";
import { loadTexts, textOf } from "@/shared/lib/textCache";
import type { FinderFilter, FinderItem } from "@/shared/lib/finder";
import type { VaultStore } from "./store";

/** The finder's filters for a vault tool (Notes, Scenes): files by name, and by what's in them. */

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

type Names = {
  label: string;
  root: string;
  title?: (path: string) => string;
  load?: () => Promise<unknown>;
};

/** Files by name (fuzzy); nothing typed: the ones opened lately. */
export function namesFilter(store: VaultStore, o: Names): FinderFilter {
  const item = (path: string, q: string) =>
    pathItem(path, q, () => void store.getState().open(path), {
      root: o.root,
      title: o.title?.(path),
    });
  return {
    id: "names",
    label: o.label,
    load: () => Promise.all([store.getState().loadIndex(), o.load?.()]),
    search: (q) =>
      topHits(
        (store.getState().index ?? []).flatMap((p) => item(p, q) ?? []),
        50,
      ),
    get: (path) => ((store.getState().index ?? []).includes(path) ? item(path, "") : null),
    suggest: () => {
      const { recent, path, index } = store.getState();
      const known = index && new Set(index);
      return recent
        .filter((p) => p !== path && (!known || known.has(p)))
        .flatMap((p) => item(p, "") ?? []);
    },
  };
}

/** Files by what's in them: every word as typed, a snippet around it (`lines`: the line it's on). */
export function contentFilter(
  store: VaultStore,
  o: { label: string; root: string; lines?: boolean; title?: (path: string) => string },
): FinderFilter {
  return {
    id: "content",
    label: o.label,
    load: async () => {
      await store.getState().loadIndex();
      await loadTexts(store.getState().index ?? []);
    },
    search: (q) => {
      const { index, path: open, text } = store.getState();
      const live = { path: open, text };
      const hits: (FinderItem & { score: number })[] = [];
      for (const path of index ?? []) {
        const t = textOf(path, live);
        if (!t) continue;
        const snip = o.lines ? lineMatch(t.text, q, t.low) : wordMatch(t.text, q, t.low);
        if (!snip) continue;
        const at = { root: o.root, title: o.title?.(path) };
        const it = pathItem(path, "", () => void store.getState().open(path), at);
        // a file whose name also matches comes first
        if (it) hits.push({ ...it, snippet: snip, score: pathItem(path, q, () => {}, at) ? 1 : 0 });
      }
      return topHits(hits, 50);
    },
  };
}
