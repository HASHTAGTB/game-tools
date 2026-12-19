import { NOTES_DIR, SCENE_DIRS } from "@/shared/lib/places";
import { isUnder } from "@/shared/lib/paths";
import { topHits } from "@/shared/lib/fuzzy";
import { loadTexts, textOf } from "@/shared/lib/textCache";
import { walkFiles } from "@/shared/lib/workspace";
import type { FinderFilter, FinderItem } from "@/shared/lib/finder";
import { pathItem } from "@/shared/vault/finder";
import { openerFor } from "./fileTools";
import { TOOLS } from "./tools";

/** The finder's Everywhere filter: the other tools' things by name, each under its tool's name. A tool's code is
 *  only loaded when Everywhere is turned on; a pick opens that tool. Notes and scenes come straight from the files
 *  (their tool may not have listed them yet), scenes by their title like the Scenes list. */

const PER_TOOL = 8;

type Source = {
  tool: string;
  name: string;
  load: () => Promise<unknown>;
  search: (q: string) => FinderItem[];
  get: (key: string) => FinderItem | null;
};

/** Notes or scenes from the files under `dirs`: by file name, or by what `titles` (loaded with them) calls a file
 *  (as its tool's list does). */
function filesSource(
  tool: string,
  name: string,
  dirs: string[],
  ext: string,
  root: string,
  titles?: (paths: string[]) => Promise<(path: string) => string>,
): Source {
  let paths: string[] = [];
  let title: ((path: string) => string) | undefined;
  const item = (p: string, q: string) => {
    const opener = openerFor(p);
    return opener ? pathItem(p, q, opener.open, { root, title: title?.(p) }) : null;
  };
  return {
    tool,
    name,
    load: async () => {
      // only these folders: the whole workspace (images, sounds) would be walked for nothing
      const found = await Promise.all(dirs.map((d) => walkFiles(d).catch(() => [])));
      paths = found.flat().filter((p) => p.endsWith(ext) && dirs.some((d) => isUnder(p, d)));
      title = titles && (await titles(paths));
    },
    search: (q) =>
      topHits(
        paths.flatMap((p) => item(p, q) ?? []),
        PER_TOOL,
      ),
    get: (p) => (paths.includes(p) ? item(p, "") : null),
  };
}

/** A scene's title from its `## title:` line, as the Scenes list shows it (else its file name). The files' text comes
 *  from the cache the Scenes tool's line search uses too. */
async function sceneTitles(paths: string[]) {
  const [{ readInfo }] = await Promise.all([import("@/tools/scenes/lib/header"), loadTexts(paths)]);
  const known = new Map<string, string>();
  for (const p of paths) {
    const t = textOf(p);
    const title = t && readInfo(t.text).title;
    if (title) known.set(p, title);
  }
  return (p: string) => known.get(p) ?? "";
}

/** Several lists' hits taken in turn (the first of each, then the second…): each best first, none crowding out the
 *  others (a name that's in many events still finds the page of that name). */
function inTurn<T>(lists: T[][], limit: number): T[] {
  const out: T[] = [];
  for (let i = 0; out.length < limit && lists.some((l) => i < l.length); i++)
    for (const l of lists) if (i < l.length && out.length < limit) out.push(l[i]);
  return out;
}

/** A tool's own finder filters (some of them), loaded with its code. */
function toolSource(
  tool: string,
  name: string,
  filters: () => Promise<FinderFilter[]>,
  ids: string[],
): Source {
  let fs: FinderFilter[] = [];
  return {
    tool,
    name,
    load: async () => {
      fs = (await filters()).filter((f) => ids.includes(f.id));
      await Promise.all(fs.map((f) => f.load?.() ?? Promise.resolve()));
    },
    search: (q) =>
      inTurn(
        fs.map((f) => f.search(q).map((it) => ({ ...it, key: `${f.id}:${it.key}` }))),
        PER_TOOL,
      ),
    get: (key) => {
      const cut = key.indexOf(":");
      const it = fs.find((f) => f.id === key.slice(0, cut))?.get?.(key.slice(cut + 1));
      return it ? { ...it, key } : null;
    },
  };
}

const SOURCES: Source[] = [
  filesSource(TOOLS.notes.path, TOOLS.notes.name, [NOTES_DIR], ".md", NOTES_DIR),
  filesSource(TOOLS.scenes.path, TOOLS.scenes.name, SCENE_DIRS, ".rpy", "renpy/game", sceneTitles),
  toolSource(
    TOOLS.timeline.path,
    TOOLS.timeline.name,
    async () => (await import("@/tools/timeline/lib/finder")).timelineFilters,
    ["events", "pages"],
  ),
  toolSource(
    TOOLS.promptBuilder.path,
    TOOLS.promptBuilder.name,
    async () => (await import("@/tools/prompt-builder/lib/finder")).promptFilters,
    ["characters"],
  ),
];

const cache = new Map<string, FinderFilter>();

/** Everywhere, as seen from the tool at `path` (its own things are left to its own filters). */
export function everywhere(path: string): FinderFilter {
  const known = cache.get(path);
  if (known) return known;
  const others = SOURCES.filter((s) => s.tool !== path);
  const keyed = (s: Source, it: FinderItem): FinderItem => ({
    ...it,
    key: `${s.tool}\n${it.key}`,
    group: s.name,
  });
  const f: FinderFilter = {
    id: "everywhere",
    label: "Everywhere",
    load: () => Promise.all(others.map((s) => s.load().catch(() => {}))),
    search: (q) => others.flatMap((s) => s.search(q).map((it) => keyed(s, it))),
    get: (key) => {
      const cut = key.indexOf("\n");
      const s = others.find((x) => x.tool === key.slice(0, cut));
      const it = s?.get(key.slice(cut + 1));
      return s && it ? keyed(s, it) : null;
    },
  };
  cache.set(path, f);
  return f;
}
