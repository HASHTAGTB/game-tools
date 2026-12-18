import { UNKNOWN_COLOR } from "@/shared/lib/colors";
import type { Category, Chapter, Filter, GroupBy, StoryEvent, Thread } from "./types";

/** What events are tagged with, one "dimension" each: their characters, their threads, and each category's items.
 *  Lanes, focus, the pickers and the pages all go through here, so a category works exactly like threads. */

type Item = { id: string; name: string; color: string; aliases?: string[] };
export type DimKey = "chars" | "threads" | `cat:${string}`;
export type Dim = {
  key: DimKey;
  /** "Characters", "Threads", or the category's name. */
  title: string;
  /** The catch-all lane's name: "No character", "No thread", "No Orte". */
  none: string;
  items: Item[];
};

export const catKey = (id: string): DimKey => `cat:${id}`;
/** The category a key stands for, or null for characters and threads. */
export const catIdOf = (k: string) => (k.startsWith("cat:") ? k.slice(4) : null);

/** Category ids that can't be used: they are the notes folders of characters and threads. */
export const RESERVED_CAT_IDS = ["characters", "threads"];

/** An event's ids in one dimension. */
export function idsOf(e: StoryEvent, k: DimKey): string[] {
  if (k === "chars") return e.chars;
  if (k === "threads") return e.threads;
  return e.cats?.[catIdOf(k)!] ?? [];
}

/** Sets an event's ids in one dimension (on a draft). An empty category is dropped from `cats`, and `cats` with it. */
export function setIds(e: StoryEvent, k: DimKey, ids: string[]) {
  if (k === "chars") e.chars = ids;
  else if (k === "threads") e.threads = ids;
  else {
    const cat = catIdOf(k)!;
    const cats = { ...e.cats };
    if (ids.length) cats[cat] = ids;
    else delete cats[cat];
    if (Object.keys(cats).length) e.cats = cats;
    else delete e.cats;
  }
}

/** What the focus picks in one dimension (empty: all). */
export function pickedIn(f: Filter, k: DimKey): string[] {
  if (k === "chars") return f.chars;
  if (k === "threads") return f.threads;
  return f.cats[catIdOf(k)!] ?? [];
}

/** The change to the focus that picks `ids` in one dimension, for `setFilter`. */
export function pickPatch(f: Filter, k: DimKey, ids: string[]): Partial<Filter> {
  if (k === "chars") return { chars: ids };
  if (k === "threads") return { threads: ids };
  const cats = { ...f.cats };
  const cat = catIdOf(k)!;
  if (ids.length) cats[cat] = ids;
  else delete cats[cat];
  return { cats };
}

/** Picks `id` in one dimension, or unpicks it. */
export const togglePick = (f: Filter, k: DimKey, id: string) => {
  const now = pickedIn(f, k);
  return pickPatch(f, k, now.includes(id) ? now.filter((x) => x !== id) : [...now, id]);
};

/** Every dimension the focus picks something in. */
const focusKeys = (f: Filter): DimKey[] => ["chars", "threads", ...Object.keys(f.cats).map(catKey)];

export const isFiltered = (f: Filter) => focusKeys(f).some((k) => pickedIn(f, k).length > 0);

/** An event the focus is on: in every dimension that picks something, it has one of the picked. */
export const matches = (e: StoryEvent, f: Filter) =>
  focusKeys(f).every((k) => {
    const picked = pickedIn(f, k);
    return !picked.length || idsOf(e, k).some((x) => picked.includes(x));
  });

/** A category's items, plus (grey) the ones events use that aren't in it any more. */
export function itemsOf(cat: Category, chapters: Chapter[]): Thread[] {
  const known = new Set(cat.items.map((t) => t.id));
  const extra: Thread[] = [];
  for (const c of chapters)
    for (const e of c.events)
      for (const id of e.cats?.[cat.id] ?? []) {
        if (!known.has(id)) {
          known.add(id);
          extra.push({ id, name: id, color: UNKNOWN_COLOR });
        }
      }
  return [...cat.items, ...extra];
}

/** All dimensions: characters (`cast`), threads, then the categories in their order. */
export function dimsOf(
  cast: Item[],
  threads: Item[],
  categories: Category[],
  chapters: Chapter[],
): Dim[] {
  return [
    { key: "chars", title: "Characters", none: "No character", items: cast },
    { key: "threads", title: "Threads", none: "No thread", items: threads },
    ...categories.map((c) => ({
      key: catKey(c.id),
      title: c.name,
      none: `No ${c.name}`,
      items: itemsOf(c, chapters),
    })),
  ];
}

/** The focus without categories that are gone (deleted in another tab, by undo, by someone else): picks in them
 *  would hide every event with no chip to undo it, and new events would be tagged with them. The same filter if
 *  nothing is gone. */
export function withoutGoneCats(f: Filter, categories: Category[]): Filter {
  const known = new Set(categories.map((c) => c.id));
  const gone = Object.keys(f.cats).filter((id) => !known.has(id));
  const groupGone = f.groupBy.startsWith("cat:") && !known.has(catIdOf(f.groupBy)!);
  if (!gone.length && !groupGone) return f;
  const cats = Object.fromEntries(Object.entries(f.cats).filter(([id]) => known.has(id)));
  return { ...f, cats, ...(groupGone ? { groupBy: "chars" as const } : {}) };
}

/** What the lanes are grouped by: the filter's choice, or characters when its category is gone. */
export const groupOf = (f: Filter, dims: Dim[]): GroupBy =>
  f.groupBy === "none" || dims.some((d) => d.key === f.groupBy) ? f.groupBy : "chars";
