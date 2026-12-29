import type { Catalog, GameVersion } from "./game";
import { thingSpan } from "./moves";
import { freeId, removeThings, roomStart, SCREEN, type Level, type Room } from "./level";

/** A level's worlds, one after the other: each is a stretch of it with everything in it, so moving one takes its
 *  windows, files and holes along. The boss room isn't in any: it stays at the end and looks like the last one. */

export type World = { look: string; from: number; to: number };

export function worldsOf(l: Level, version: GameVersion, room: Room): World[] {
  const end = roomStart(l, room);
  const starts: [number, string][] =
    l.welten[0]?.[0] === 0 ? l.welten : [[0, version.look], ...l.welten];
  return starts.map(([from, look], i) => ({
    look,
    from: Math.min(from, end),
    to: Math.min(starts[i + 1]?.[0] ?? end, end),
  }));
}

/** The level `was` with its worlds in this order (one left out goes, with what's in it). Changes `l`. */
export function arrangeWorlds(
  l: Level,
  was: Level,
  order: World[],
  { version, room }: { version: GameVersion; room: Room },
  c: Catalog,
) {
  Object.assign(l, structuredClone(was));
  const old = worldsOf(was, version, room);
  const end = roomStart(was, room);
  let at = 0;
  /** How far each world moves, by where it began. */
  const by = new Map<number, number>();
  const starts = order.map((w): [number, string] => {
    by.set(w.from, at - w.from);
    at += w.to - w.from;
    return [at - (w.to - w.from), w.look];
  });
  /** How far what's here moves; undefined: its world is gone. */
  const move = (x: number) => by.get((old.findLast((o) => x >= o.from) ?? old[0]).from);

  const inRoom = new Set(
    [...l.dinge, ...l.dateien].filter((t) => thingSpan(t, c)[0] >= end).map((t) => t.id),
  );
  const outside = (t: { id: string }) => !inRoom.has(t.id);
  const gone = [...l.dinge, ...l.dateien].filter((t) => outside(t) && move(t.x) === undefined);
  removeThings(l, new Set(gone.map((t) => t.id)));
  const left = [...l.dinge, ...l.dateien];
  for (const t of left.filter(outside)) t.x += move(t.x)!;
  const [holes, roomHoles] = [
    l.loecher.filter(([a]) => a < end),
    l.loecher.filter(([a]) => a >= end),
  ];
  const moved = holes.flatMap(([a, b]): [number, number][] => {
    const d = move(a);
    return d === undefined ? [] : [[a + d, b + d]];
  });
  // the boss room begins behind all of it: what's last now may reach further than its world
  const last = [...left.filter(outside).map((t) => thingSpan(t, c)), ...moved].map(([, to]) => to);
  const shift = Math.max(at, SCREEN, ...last) - end;
  for (const t of left) if (!outside(t)) t.x += shift;
  l.loecher = [...moved, ...roomHoles.map(([a, b]): [number, number] => [a + shift, b + shift])];
  l.ende += shift;
  setStarts(l, starts, version);
}

/** A new, empty world in front of the boss room. Where worlds open through a "Bilder" window, it gets one. */
export function addWorld(
  l: Level,
  look: string,
  { version, room }: { version: GameVersion; room: Room },
  c: Catalog,
) {
  const starts = worldsOf(l, version, room).map((w): [number, string] => [w.from, w.look]);
  const at = roomStart(l, room);
  const long = SCREEN * 2;
  for (const t of [...l.dinge, ...l.dateien]) if (thingSpan(t, c)[0] >= at) t.x += long;
  for (const h of l.loecher)
    if (h[0] >= at) {
      h[0] += long;
      h[1] += long;
    }
  l.ende += long;
  setStarts(l, [...starts, [at, look]], version);
  if (version.tore)
    l.dinge.push({ id: freeId(l, "f"), art: "Fenster", bild: 1, x: at + 141, hoch: 231 });
}

/** The first one is left out where it's the version's own look: small files, small diffs. */
function setStarts(l: Level, starts: [number, string][], version: GameVersion) {
  l.welten = starts[0][1] === version.look ? starts.slice(1) : starts;
}

/** The worlds that can be put behind the last one. */
export const worldsToAdd = (c: Catalog, version: GameVersion, worlds: World[]) =>
  [version.look, ...c.welten].filter((look) => look !== worlds.at(-1)?.look);
