import type { Catalog } from "./game";
import { roomStart, SCREEN, snap, type Blatt, type Ding, type Level, type Room } from "./level";
import { fileBox, sizeOf } from "./view";

/** Moving things along the level. Two rules hold for all of it: what's moved together keeps its distances (at an edge
 *  the whole group stops, not each thing for itself), and where Clippy is locked into the boss room, a thing is in it or
 *  in front of it, never half in. */

type Span = [from: number, to: number];

/** Where a thing begins and ends along the level, with the way a "Kopieren" window travels. */
export function thingSpan(t: Omit<Ding, "id"> | Omit<Blatt, "id">, c: Catalog): Span {
  if ("art" in t) return [t.x, t.x + sizeOf(t, c)[0] + (t.weit ?? 0)];
  const b = fileBox(t, c);
  return [b.x, b.x + b.w];
}

/** The boss room's edge, if nothing may stand across it. */
const wall = (l: Level, room: Room) => (room.fest ? roomStart(l, room) : null);

/** Where these can go, all together: `free` says if they fit once moved by this much, `stops` are the last places
 *  before they wouldn't. */
function roomFor(spans: Span[], l: Level, room: Room) {
  const start = wall(l, room);
  const least = Math.min(0, -Math.min(...spans.map(([a]) => a))),
    most = l.ende - Math.max(...spans.map(([, b]) => b));
  const free = (by: number) =>
    by >= least &&
    by <= most &&
    (start === null || !spans.some(([a, b]) => a + by < start && b + by > start));
  const edges = start === null ? [] : spans.flatMap(([a, b]) => [start - b, start - a]);
  const stops = [least, most, ...edges].filter(free);
  return { free, stops, least };
}

/** How far these really go when they are put `by` further: to the nearest place where all of them fit. */
export function settle(spans: Span[], by: number, l: Level, room: Room) {
  if (!spans.length) return by;
  const { free, stops, least } = roomFor(spans, l, room);
  if (free(by)) return by;
  return stops.toSorted((a, b) => Math.abs(a - by) - Math.abs(b - by))[0] ?? Math.max(least, by);
}

/** The same for a step with the arrow keys: up to the edge first, and from there past it. */
export function stepTo(spans: Span[], by: number, l: Level, room: Room) {
  const { free, stops } = roomFor(spans, l, room);
  if (!by || free(by)) return by;
  const ahead = stops.filter((s) => s * by > 0).toSorted((a, b) => Math.abs(a) - Math.abs(b));
  return ahead.findLast((s) => Math.abs(s) <= Math.abs(by)) ?? ahead[0] ?? 0;
}

const things = (l: Level) => [...l.dinge, ...l.dateien];
const spansOf = (l: Level, ids: readonly string[], c: Catalog) =>
  things(l)
    .filter((t) => ids.includes(t.id))
    .map((t) => thingSpan(t, c));

/** Puts these where they were in `was`, but this much further along and up. Changes `l`. */
export function moveThings(
  l: Level,
  was: Level,
  ids: readonly string[],
  { by, up, how }: { by: number; up: number; how: typeof settle },
  c: Catalog,
  room: Room,
) {
  const from = new Map(
    things(was)
      .filter((t) => ids.includes(t.id))
      .map((t) => [t.id, { x: t.x, hoch: t.hoch }]),
  );
  if (!from.size) return;
  // straight up and down it stays where it is, wherever that is
  const dx = by && how(spansOf(was, ids, c), by, was, room);
  const lowest = Math.min(...[...from.values()].map((s) => s.hoch));
  const dy = Math.max(up, Math.min(0, -lowest));
  for (const t of things(l)) {
    const s = from.get(t.id);
    if (!s) continue;
    t.x = s.x + dx;
    t.hoch = s.hoch + dy;
  }
}

/** Makes one thing fit again after it was put somewhere or got wider. Changes `t`. */
export function fitIn(t: Ding | Blatt, l: Level, room: Room, c: Catalog) {
  if ("art" in t && t.weit) {
    const start = wall(l, room);
    const left = (start !== null && t.x < start ? start : l.ende) - t.x - sizeOf(t, c)[0];
    t.weit = Math.min(t.weit, Math.max(3, left));
  }
  t.x += settle([thingSpan(t, c)], 0, l, room);
}

/** The shortest a world gets. */
const SHORTEST = 600;

/** The level `was` with its end here, the boss room and everything that reaches into it moved along. It stops at the
 *  last thing in front of that. Changes `l`. */
export function moveEnd(l: Level, was: Level, to: number, room: Room, c: Catalog) {
  const start = roomStart(was, room);
  const along = ([, end]: Span) => end > start;
  const spans = [...things(was).map((t) => thingSpan(t, c)), ...was.loecher];
  const first = Math.min(start, ...spans.filter(along).map(([from]) => from));
  const last = Math.max(
    ...spans.filter((s) => !along(s)).map(([, end]) => end),
    ...was.welten.filter(([x]) => x < start).map(([x]) => x + SHORTEST),
  );
  // no room in between already: then it can't get shorter, but it doesn't grow by itself
  const least = Math.min(0, Math.max(SCREEN * 2 - was.ende, last - first));
  const by = Math.max(least, to - was.ende);
  const moved = <T extends Ding | Blatt>(t: T): T =>
    along(thingSpan(t, c)) ? { ...t, x: t.x + by } : t;
  l.dinge = was.dinge.map(moved);
  l.dateien = was.dateien.map(moved);
  l.loecher = was.loecher.map(([a, b]) => (along([a, b]) ? [a + by, b + by] : [a, b]));
  l.welten = was.welten.map(([x, look]) => [x >= start ? x + by : x, look]);
  l.ende = was.ende + by;
}

/** Moves where a world begins, never past the ones next to it or into the boss room. Changes `l`. */
export function moveBorder(l: Level, i: number, to: number, room: Room) {
  const least = (l.welten[i - 1]?.[0] ?? 0) + SHORTEST,
    most = Math.min(l.welten[i + 1]?.[0] ?? Infinity, roomStart(l, room)) - SHORTEST;
  l.welten[i][0] = Math.max(least, Math.min(most, snap(to)));
}

/** A hole's edges, kept in the level, and in front of a boss room he's locked into. `whole`: it's moved, so it keeps its width. */
export function holeAt([from, to]: Span, l: Level, room: Room, whole: boolean): Span {
  const end = wall(l, room) ?? l.ende;
  if (!whole) return [Math.max(0, from), Math.min(end, to)];
  const by = Math.max(-from, Math.min(0, end - to));
  return [from + by, to + by];
}
