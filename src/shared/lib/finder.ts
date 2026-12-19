import type { Snippet } from "./fuzzy";
import { browserPrefs } from "./toolState";

/** What the finder (Ctrl+K, shared/ui/finder.tsx) searches, and which hits it lists. One search for the whole app:
 *  the tools give it sources (app/search.ts installs them at start), and each person's filters (lib/settings.ts,
 *  edited in the settings popup) group them into the finder's chips. Which chips are on is remembered once for every
 *  tool.
 *
 *  A source is one fixed kind of thing to search (note names, story scene lines, Timeline event notes, preset tags):
 *  never one per thing a user can add or delete. A filter is a named chip holding some sources in the order their hits
 *  are listed; with several chips on, their sources are listed in the chips' order, each once. */

/** One thing the finder can open. */
export type FinderItem = {
  /** Unique within its source; also how a recent pick finds it again (`SearchSource.get`). */
  key: string;
  title: string;
  /** Matched letters in the title. */
  marks?: number[];
  /** Where it is: a folder, a chapter. */
  detail?: string;
  /** The text around a content hit; `line` (from 0): which line of its text it's on. */
  snippet?: Snippet & { line?: number };
  /** A colour for its marker (a character's), readable on ink. */
  color?: string;
  /** Opens it (a content hit: at the place it was found). The finder closes first. */
  pick: () => void;
};

export type SearchSource = {
  id: string;
  /** The tool it belongs to (its path): the current tool's come first when the settings say so. */
  tool: string;
  /** The heading of its hits, and its name in the settings. */
  label: string;
  /** What it searches, in a sentence: the settings' tooltip. */
  hint?: string;
  /** Loads what it searches: when the finder opens with it on (or it's turned on). */
  load?: () => Promise<unknown>;
  /** Its hits for a query, best first. */
  search: (q: string) => FinderItem[];
  /** An item by key, for the recent picks; null if it's gone. */
  get?: (key: string) => FinderItem | null;
  /** Shown with nothing typed in its own tool, after the recent picks. */
  suggest?: () => FinderItem[];
};

/** A chip of the finder: the sources it searches, in the order their hits are listed. */
export type SearchFilter = { id: string; name: string; sources: string[] };

/** The finder's setup in the settings (lib/settings.ts). */
export type SearchSetup = {
  filters: SearchFilter[];
  /** Inside each filter, the sources of the tool you're in come first. */
  currentFirst: boolean;
};

/** Everyone's filters until they change them (picked by the user, 2026-12-19). */
export const DEFAULT_FILTERS: SearchFilter[] = [
  {
    id: "filenames",
    name: "Filenames",
    sources: ["tl-pages", "tl-events", "story-scenes", "note-names", "pb-characters", "dev-scenes"],
  },
  {
    id: "notes",
    name: "Notes",
    sources: ["tl-page-notes", "tl-event-notes", "note-text"],
  },
  { id: "scenes", name: "Scenes", sources: ["story-lines", "dev-lines"] },
  {
    id: "tags",
    name: "Tags",
    sources: ["pb-base", "pb-presets", "pb-toggles"],
  },
];

/** An item and the source it came from (remembered with a pick). */
export type Hit = FinderItem & { f: string };
/** A heading and its items; `source` when they're one source's hits (it can still be loading). */
export type Group = { label: string; source?: string; items: Hit[] };

let installed: SearchSource[] = [];
let toolNames: { path: string; name: string }[] = [];
/** The app's sources (app/search.ts), and its tools' names for the settings. */
export function installSources(s: SearchSource[], tools: { path: string; name: string }[]) {
  installed = s;
  toolNames = tools;
}

/** Every source, grouped by its tool (in the order the app lists them), for the settings. */
export function sourcesByTool(): {
  tool: string;
  name: string;
  sources: SearchSource[];
}[] {
  return toolNames.flatMap((t) => {
    const sources = installed.filter((s) => s.tool === t.path);
    return sources.length ? [{ tool: t.path, name: t.name, sources }] : [];
  });
}

export const sourceById = (id: string) => installed.find((s) => s.id === id);

/** A filter's sources that exist (a setting can name one the app no longer has). `tool`: the tool you're in, whose
 *  sources come first if the settings say so. */
function sourcesOf(f: SearchFilter, o: SearchSetup, tool: string | null): SearchSource[] {
  const list = f.sources.flatMap((id) => sourceById(id) ?? []);
  return tool && o.currentFirst
    ? [...list.filter((s) => s.tool === tool), ...list.filter((s) => s.tool !== tool)]
    : list;
}

/** The chips: the filters that search something, in the settings' order. */
export const chipsFor = (o: SearchSetup) =>
  o.filters
    .filter((f) => sourcesOf(f, o, null).length)
    .map((f) => ({ id: f.id, label: f.name || "Untitled" }));

type RecentPick = { f: string; k: string };
/** The chips that are on, and what was picked lately: the same in every tool. This browser only. */
const prefs = browserPrefs("search", (p) => ({
  on: Array.isArray(p.on) ? (p.on as string[]) : [],
  recent: Array.isArray(p.recent) ? (p.recent as RecentPick[]) : [],
}));
const RECENT = 8;
/** Content sources list every line they find, so a group can be long (the sources cap themselves too). */
const PER_GROUP = 200;

/** The chips that were on last time (still there), else the first. */
export function chipsOn(chips: { id: string }[]): string[] {
  const saved = prefs.read().on.filter((c) => chips.some((x) => x.id === c));
  return saved.length ? saved : chips.slice(0, 1).map((c) => c.id);
}

export function saveChipsOn(on: string[]) {
  prefs.write({ ...prefs.read(), on });
}

export function remember(hit: Hit) {
  const p = prefs.read();
  const list = p.recent.filter((r) => r.f !== hit.f || r.k !== hit.key);
  prefs.write({
    ...p,
    recent: [{ f: hit.f, k: hit.key }, ...list].slice(0, 20),
  });
}

/** The sources the chips that are on search: each chip's in the chips' order, each source once. */
export function sourcesOn(o: SearchSetup, tool: string, on: string[]): SearchSource[] {
  const seen = new Set<string>();
  return o.filters
    .filter((f) => on.includes(f.id))
    .flatMap((f) => sourcesOf(f, o, tool))
    .filter((s) => !seen.has(s.id) && !!seen.add(s.id));
}

/** What the list shows: with nothing typed the recent picks and the tool's suggestions, else each source's hits.
 *  A source with no hits is left out, unless it's still loading ("Reading…"). */
export function groupsFor(
  o: SearchSetup,
  tool: string,
  on: string[],
  q: string,
  pending: Set<string>,
): Group[] {
  const active = sourcesOn(o, tool, on);
  if (!q.trim()) return recentGroups(active, tool);
  return active.flatMap((s): Group[] => {
    const items = s
      .search(q)
      .slice(0, PER_GROUP)
      .map((h) => ({ ...h, f: s.id }));
    return items.length || pending.has(s.id) ? [{ label: s.label, source: s.id, items }] : [];
  });
}

/** The recent picks (those the sources that are on still have), then the tool's own suggestions: one "Recent" list. */
function recentGroups(active: SearchSource[], tool: string): Group[] {
  const seen = new Set<string>();
  const items: Hit[] = [];
  const add = (f: string, it: FinderItem | null | undefined) => {
    const id = `${f}\n${it?.key}`;
    if (!it || seen.has(id)) return;
    seen.add(id);
    items.push({ ...it, f });
  };
  for (const r of prefs.read().recent) add(r.f, active.find((s) => s.id === r.f)?.get?.(r.k));
  for (const s of active) if (s.tool === tool) for (const it of s.suggest?.() ?? []) add(s.id, it);
  return items.length ? [{ label: "Recent", items: items.slice(0, RECENT) }] : [];
}
