import type { RosterCharacter } from "@/shared/lib/roster";
import { matches } from "./model";
import type { Chapter, Filter, StoryEvent, Thread } from "./types";

export const ROW_H = 70;
export const CARD_H = 62;
export const LANE_PAD = 6;
const CHAPTER_PAD = 8;
/** Width of a folded chapter. */
const STRIP_W = 34;
export const BASE_COL_W = 176;
const MIN_ROW_H = 26;

/** Row height where a chapter needs `n` rows in one lane: a crowded lane squashes its cards rather than growing
 *  to n full rows (which would make it that tall across the whole story). */
const rowHeight = (n: number) =>
  n <= 1 ? ROW_H : Math.max(MIN_ROW_H, Math.floor((ROW_H * 1.5) / n));
const cardGap = (n: number) => (n <= 1 ? ROW_H - CARD_H : 4);

/** A lane is a character, a thread, everything ("none" grouping), or the catch-all for events with no character /
 *  no thread (`id` null). */
type LaneDef = { key: string; id: string | null; name: string; color: string };

type Box = { x: number; y: number; w: number; h: number };
type PlacedColumn = { i: number; x: number; w: number; label: string };
type PlacedChapter = {
  chapter: Chapter;
  x: number;
  w: number;
  columns: PlacedColumn[];
  folded: boolean;
};
export type Lane = LaneDef & { y: number; h: number };
export type Card = { event: StoryEvent; chapter: Chapter; lane: LaneDef; box: Box; dim: boolean };

export type Layout = {
  chapters: PlacedChapter[];
  lanes: Lane[];
  cards: Card[];
  /** Each event's first card, where arrows attach. */
  primary: Map<string, Card>;
  width: number;
  height: number;
};

export const UNSORTED = "__none";

export function laneDefs(
  filter: Filter,
  cast: RosterCharacter[],
  threads: Thread[],
  events: StoryEvent[],
): LaneDef[] {
  if (filter.groupBy === "none")
    return [{ key: "all", id: null, name: "Story", color: "var(--color-caramel)" }];
  const byChar = filter.groupBy === "chars";
  const items = byChar ? cast : threads;
  const picked = byChar ? filter.chars : filter.threads;
  const lanes: LaneDef[] = items
    .filter((x) => !picked.length || picked.includes(x.id))
    .map((x) => ({ key: x.id, id: x.id, name: x.name, color: x.color }));
  if (events.some((e) => (byChar ? e.chars : e.threads).length === 0))
    lanes.push({
      key: UNSORTED,
      id: null,
      name: byChar ? "No character" : "No thread",
      color: "var(--color-taupe)",
    });
  return lanes;
}

/** Which lanes an event shows on. */
export function lanesOf(e: StoryEvent, filter: Filter, lanes: LaneDef[]): LaneDef[] {
  if (filter.groupBy === "none") return lanes;
  const ids = filter.groupBy === "chars" ? e.chars : e.threads;
  if (!ids.length) return lanes.filter((l) => l.key === UNSORTED);
  return lanes.filter((l) => l.id && ids.includes(l.id));
}

type Item = { chapter: Chapter; event: StoryEvent; lane: LaneDef };
type Shown = (e: StoryEvent) => boolean;

const end = (e: StoryEvent) => e.col + (e.span ?? 1);

/** One chapter along x from `x`: its columns (a hidden or folded one is 0 wide). */
function placeChapter(
  chapter: Chapter,
  x: number,
  colW: number,
  folded: boolean,
  hide: boolean,
  shown: Shown,
): PlacedChapter {
  const covered = new Set<number>();
  for (const e of chapter.events) if (shown(e)) for (let c = e.col; c < end(e); c++) covered.add(c);
  const isFolded = folded || (hide && covered.size === 0);
  const columns: PlacedColumn[] = [];
  let cx = x + CHAPTER_PAD;
  chapter.columns.forEach((label, i) => {
    const w = isFolded || (hide && !covered.has(i)) ? 0 : colW;
    columns.push({ i, x: cx, w, label });
    cx += w;
  });
  const w = isFolded ? STRIP_W : cx - x + CHAPTER_PAD;
  return { chapter, x, w, columns, folded: isFolded };
}

/** Chapters and columns along x. */
function placeChapters(
  chapters: Chapter[],
  colW: number,
  folded: Set<string>,
  hide: boolean,
  shown: Shown,
) {
  let x = 0;
  const placed: PlacedChapter[] = [];
  for (const chapter of chapters) {
    const pc = placeChapter(chapter, x, colW, folded.has(chapter.id), hide, shown);
    placed.push(pc);
    x += pc.w;
  }
  return { placed, width: x };
}

/** Packs a chapter's cards on a lane into rows (each in the first row free at its column). */
function packRows(evs: StoryEvent[], rowOf: Map<StoryEvent, number>) {
  const ends: number[] = [];
  for (const e of [...evs].sort((a, b) => a.col - b.col || (b.span ?? 1) - (a.span ?? 1))) {
    let r = ends.findIndex((x) => x <= e.col);
    if (r < 0) {
      r = ends.length;
      ends.push(0);
    }
    ends[r] = end(e);
    rowOf.set(e, r);
  }
  return ends.length;
}

/** One lane's rows: each chapter's cards packed into rows; the chapter that needs the most room sets the lane's
 *  height. */
function laneRows(mine: Item[], placed: PlacedChapter[]) {
  let inner = ROW_H;
  const rowOf = new Map<StoryEvent, number>();
  const rowsIn = new Map<string, number>();
  for (const pc of placed) {
    if (pc.folded) continue;
    const n = packRows(
      mine.filter((i) => i.chapter === pc.chapter).map((i) => i.event),
      rowOf,
    );
    rowsIn.set(pc.chapter.id, n);
    inner = Math.max(inner, n * rowHeight(n));
  }
  return { rowOf, rowsIn, h: inner + LANE_PAD * 2 };
}

/** A card's box on its lane (at `y`), or null when its chapter is folded or its columns are hidden. */
function cardBox(
  it: Item,
  pc: PlacedChapter,
  y: number,
  rows: ReturnType<typeof laneRows>,
): Box | null {
  if (pc.folded) return null;
  const cols = pc.columns.slice(it.event.col, end(it.event));
  if (!cols.length) return null;
  const cx = cols[0].x,
    cw = cols.reduce((s, c) => s + c.w, 0);
  if (cw <= 0) return null;
  const n = rows.rowsIn.get(it.chapter.id) ?? 1,
    rh = rowHeight(n),
    gap = cardGap(n);
  return {
    x: cx + 3,
    y: y + LANE_PAD + rows.rowOf.get(it.event)! * rh + gap / 2,
    w: cw - 6,
    h: rh - gap,
  };
}

export function layout(
  chapters: Chapter[],
  lanes: LaneDef[],
  filter: Filter,
  colW: number,
  folded: Set<string>,
): Layout {
  const hide = filter.hideOthers;
  const shown = (e: StoryEvent) => !hide || matches(e, filter);

  // which lanes have something to show (hidden mode drops empty ones)
  const items: Item[] = chapters.flatMap((chapter) =>
    chapter.events
      .filter(shown)
      .flatMap((event) => lanesOf(event, filter, lanes).map((lane) => ({ chapter, event, lane }))),
  );
  const used = new Set(items.map((i) => i.lane.key));
  const liveLanes = hide ? lanes.filter((l) => used.has(l.key)) : lanes;

  const { placed, width } = placeChapters(chapters, colW, folded, hide, shown);
  const chapterOf = new Map(placed.map((p) => [p.chapter.id, p]));

  // lanes along y
  const out: Lane[] = [];
  const cards: Card[] = [];
  const primary = new Map<string, Card>();
  let y = 0;
  for (const lane of liveLanes) {
    const mine = items.filter((i) => i.lane.key === lane.key);
    const rows = laneRows(mine, placed);
    for (const it of mine) {
      const box = cardBox(it, chapterOf.get(it.chapter.id)!, y, rows);
      if (!box) continue;
      const card: Card = {
        event: it.event,
        chapter: it.chapter,
        lane,
        box,
        dim: !hide && !matches(it.event, filter),
      };
      cards.push(card);
      if (!primary.has(it.event.id)) primary.set(it.event.id, card);
    }
    out.push({ ...lane, y, h: rows.h });
    y += rows.h;
  }
  return { chapters: placed, lanes: out, cards, primary, width, height: y };
}

/** The chapter column under `x`, if any (folded chapters and hidden columns aren't targets). */
export function columnAt(lay: Layout, x: number): { chapter: Chapter; col: number } | null {
  for (const pc of lay.chapters) {
    if (pc.folded || x < pc.x || x >= pc.x + pc.w) continue;
    const vis = pc.columns.filter((c) => c.w > 0);
    if (!vis.length) return null;
    const hit =
      vis.find((c) => x >= c.x && x < c.x + c.w) ?? (x < vis[0].x ? vis[0] : vis[vis.length - 1]);
    return { chapter: pc.chapter, col: hit.i };
  }
  return null;
}
