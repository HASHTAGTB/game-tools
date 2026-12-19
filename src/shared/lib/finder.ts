import type { Snippet } from "./fuzzy";
import { browserPrefs } from "./toolState";

/** What the finder (Ctrl+K, shared/ui/finder.tsx) works with: what a tool gives it, and which hits it lists. */

/** One thing the finder can open. */
export type FinderItem = {
  /** Unique within its filter; also how a recent pick finds it again (`FinderFilter.get`). */
  key: string;
  title: string;
  /** Matched letters in the title. */
  marks?: number[];
  /** Where it is: a folder, a chapter. */
  detail?: string;
  /** The text around a content hit. */
  snippet?: Snippet;
  /** A colour for its marker (a character's), readable on ink. */
  color?: string;
  /** Heading it's listed under instead of its filter's (Everywhere: the tool's name). */
  group?: string;
  /** Opens it. The finder closes first. */
  pick: () => void;
};

export type FinderFilter = {
  id: string;
  /** The chip's text, and the heading of its hits. */
  label: string;
  /** Loads what it searches; called when the finder opens with the filter on (or it's turned on). */
  load?: () => Promise<unknown>;
  /** Its hits for a query, best first. */
  search: (q: string) => FinderItem[];
  /** An item by key, for the recent picks; null if it's gone. */
  get?: (key: string) => FinderItem | null;
  /** Shown with nothing typed, after the recent picks. */
  suggest?: () => FinderItem[];
};

/** What a tool gives the finder. `filters` must keep their identity between renders (read state when called). */
export type Find = {
  filters: FinderFilter[];
  /** In the pill and the field: "Find a note…". */
  placeholder: string;
  disabled?: boolean;
};

/** An item and the filter it came from (remembered with a pick). */
export type Hit = FinderItem & { f: string };
/** A heading and its items; `filter` when they're one filter's hits (it can still be loading). */
export type Group = { label: string; filter?: string; items: Hit[] };

type Pick = { f: string; k: string };
/** Per tool (its path): the filters that are on, and what was picked lately. This browser only. */
const prefs = browserPrefs("finder", (p) => ({
  on: (p.on ?? {}) as Record<string, string[]>,
  recent: (p.recent ?? {}) as Record<string, Pick[]>,
}));
const RECENT = 8;
const PER_GROUP = 30;

/** The filters that were on last time in `tool` (still there), else the first. */
export function filtersOn(tool: string, filters: FinderFilter[]): string[] {
  const saved = (prefs.read().on[tool] ?? []).filter((f) => filters.some((x) => x.id === f));
  return saved.length ? saved : [filters[0].id];
}

export function saveFiltersOn(tool: string, on: string[]) {
  const p = prefs.read();
  prefs.write({ ...p, on: { ...p.on, [tool]: on } });
}

export function remember(tool: string, hit: Hit) {
  const all = prefs.read();
  const list = (all.recent[tool] ?? []).filter((r) => r.f !== hit.f || r.k !== hit.key);
  prefs.write({
    ...all,
    recent: { ...all.recent, [tool]: [{ f: hit.f, k: hit.key }, ...list].slice(0, 20) },
  });
}

/** What the list shows: with nothing typed the recent picks and suggestions, else each filter's hits. */
export function groupsFor(filters: FinderFilter[], on: string[], q: string, tool: string): Group[] {
  const active = filters.filter((f) => on.includes(f.id));
  return q.trim() ? active.flatMap((f) => hitGroups(f, q)) : recentGroups(active, tool);
}

/** The recent picks here (those the filters that are on still have), then their suggestions: one "Recent" list. */
function recentGroups(active: FinderFilter[], tool: string): Group[] {
  const seen = new Set<string>();
  const items: Hit[] = [];
  const add = (f: string, it: FinderItem | null | undefined) => {
    const id = `${f}\n${it?.key}`;
    if (!it || seen.has(id)) return;
    seen.add(id);
    items.push({ ...it, f });
  };
  for (const r of prefs.read().recent[tool] ?? [])
    add(r.f, active.find((f) => f.id === r.f)?.get?.(r.k));
  for (const f of active) for (const it of f.suggest?.() ?? []) add(f.id, it);
  return items.length ? [{ label: "Recent", items: items.slice(0, RECENT) }] : [];
}

/** A filter's hits under its name, or under the items' own groups (Everywhere's tools). Always at least its own
 *  heading, so "Reading…" and "Nothing found" have a place. */
function hitGroups(f: FinderFilter, q: string): Group[] {
  const by = new Map<string, Hit[]>();
  for (const h of f.search(q)) {
    const g = h.group ?? f.label;
    by.set(g, [...(by.get(g) ?? []), { ...h, f: f.id }]);
  }
  if (!by.size) return [{ label: f.label, filter: f.id, items: [] }];
  return [...by].map(([label, items]) => ({
    label,
    filter: f.id,
    items: items.slice(0, PER_GROUP),
  }));
}
