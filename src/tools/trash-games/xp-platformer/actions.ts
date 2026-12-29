import { useTrash, type Open, type Slot } from "../state";
import { gridOf, useGameCode, type GameVersion } from "./game";
import {
  freeId,
  isIcon,
  numberOf,
  relinked,
  removeThings,
  snap,
  versionOf,
  type Blatt,
  type Ding,
  type Level,
} from "./level";
import { holeAt, moveThings, settle, stepTo, thingSpan } from "./moves";
import { NEW_HOLE } from "./paint";
import { sizeOf, useBoard, type Stamp } from "./view";

/** What the board, the keys and the panel do to the open level. */

const st = useTrash.getState;

/** Is this one of the level's things (a window, icon or file), not a hole or a border? */
export const isThing = (sel: string) => !sel.includes(":") && sel !== "end";

/** Where a stamp goes when the pointer is here: a window or icon hangs in the middle of it. */
export function stampSpot(stamp: Stamp, x: number, hoch: number, { level, room }: Open) {
  const catalog = useGameCode.getState().catalog!;
  if (stamp.kind === "hole") {
    const from = snap(x - NEW_HOLE / 2);
    return { x: holeAt([from, from + NEW_HOLE], level, room, true)[0], hoch: 0 };
  }
  const isFile = stamp.kind === "file";
  const [w, h] = isFile ? [0, -44] : sizeOf(stamp.ding, catalog);
  const at = { x: snap(x - w / 2), hoch: Math.max(0, snap(hoch + h / 2)) };
  const span = thingSpan(isFile ? at : { ...stamp.ding, ...at }, catalog);
  return { ...at, x: at.x + settle([span], 0, level, room) };
}

/** Can a level of this version have it? One picked for another version may still be in hand. */
const canHave = (stamp: Stamp, v: GameVersion) =>
  stamp.kind === "ding"
    ? v.teile.some((t) => t.art === stamp.ding.art && t.bild === stamp.ding.bild)
    : v.kann.includes(stamp.kind === "file" ? "dateien" : "loecher");

/** Puts the stamp down there and selects what it made. */
export function putDown(stamp: Stamp, at: { x: number; hoch: number }, open: Open) {
  if (!canHave(stamp, open.version)) return;
  const spot = stampSpot(stamp, at.x, at.hoch, open);
  let made = "";
  st().edit((l) => {
    if (stamp.kind === "ding") {
      made = freeId(l, isIcon(stamp.ding) ? "i" : "f");
      l.dinge.push({ id: made, ...stamp.ding, ...spot });
    } else if (stamp.kind === "file") {
      made = freeId(l, "d");
      l.dateien.push({ id: made, ...spot });
    } else {
      made = `hole:${l.loecher.length}`;
      l.loecher.push([spot.x, spot.x + NEW_HOLE]);
    }
  });
  if (made) st().select([made]);
}

export function removeSelected() {
  const sel = st().selection;
  const gone = new Set(sel.filter(isThing));
  const at = (kind: string) =>
    new Set(sel.filter((s) => s.startsWith(`${kind}:`)).map((s) => Number(s.split(":")[1])));
  const holes = at("hole"),
    worlds = at("world");
  if (!gone.size && !holes.size && !worlds.size) return;
  st().edit((l) => {
    removeThings(l, gone);
    l.loecher = l.loecher.filter((_, i) => !holes.has(i));
    l.welten = l.welten.filter((_, i) => !worlds.has(i));
  });
  st().select([]);
}

/** Arrow keys: everything selected a bit to the side or up, as one. */
export function nudge({ room }: Open, by: number, up: number) {
  const ids = st().selection.filter(isThing);
  if (!ids.length) return false;
  const catalog = useGameCode.getState().catalog!;
  st().edit((l) => moveThings(l, l, ids, { by, up, how: stepTo }, catalog, room), "nudge");
}

type Clip = { dinge: Ding[]; dateien: Blatt[] };
let clip: Clip | null = null;

export function copySelected(l: Level) {
  const has = (x: { id: string }) => st().selection.includes(x.id);
  const next = { dinge: l.dinge.filter(has), dateien: l.dateien.filter(has) };
  if (!next.dinge.length && !next.dateien.length) return false;
  clip = structuredClone(next);
}

/** The copy's link to the copy of what the original was linked to; gone if that wasn't copied. */
function relink<K extends string>(x: { [key in K]?: string }, key: K, ids: Map<string, string>) {
  const to = ids.get(x[key] ?? "");
  if (to) x[key] = to;
  else delete x[key];
}

/** What of it this version can have: it may be from a later one. */
function possible(c: Clip, v: GameVersion): Clip {
  const can = (what: string) => v.kann.includes(what);
  const next = structuredClone(c);
  return {
    dinge: next.dinge.flatMap((d) => {
      if (!canHave({ kind: "ding", ding: d }, v)) return [];
      if (!can("x")) {
        delete d.folgt;
        delete d.offen;
      }
      return [d];
    }),
    dateien: can("dateien") ? next.dateien : [],
  };
}

/** Copies in, with new ids; links between them stay, others go. `far`: how far from the originals, and if there's no
 *  room, the other way. */
function insert(c: Clip, { version, room }: Open, ...far: number[]) {
  const made: string[] = [];
  const catalog = useGameCode.getState().catalog!;
  st().edit((l) => {
    const ids = new Map<string, string>();
    const fresh = possible(c, version);
    const spans = [...fresh.dinge, ...fresh.dateien].map((t) => thingSpan(t, catalog));
    const by = far.map((x) => settle(spans, snap(x), l, room)).find(Boolean) ?? 0;
    for (const x of [...fresh.dinge, ...fresh.dateien]) {
      const isFile = !("art" in x);
      const id = freeId(l, isFile ? "d" : isIcon(x) ? "i" : "f");
      ids.set(x.id, id);
      made.push(id);
      x.id = id;
      x.x += by;
      if (isFile) l.dateien.push(x);
      else l.dinge.push(x);
    }
    relinked(fresh, () => {
      for (const d of fresh.dinge) relink(d, "folgt", ids);
    });
    for (const b of fresh.dateien) relink(b, "hinter", ids);
  });
  if (made.length) st().select(made);
  if (made.length < c.dinge.length + c.dateien.length)
    st().setNotice("This version can't have everything of that, so some was left out.");
}

/** In the middle of what the board shows (or under the pointer). */
export function paste(open: Open) {
  if (!clip) return false;
  const { view, size, pointer } = useBoard.getState();
  const xs = [...clip.dinge, ...clip.dateien].map((x) => x.x);
  const middle = (Math.min(...xs) + Math.max(...xs)) / 2;
  insert(clip, open, (pointer?.x ?? view.x + size.w / view.z / 2) - middle);
}

export function duplicateSelected(open: Open) {
  const before = clip;
  if (copySelected(open.level) === false) return false;
  insert(clip!, open, 60, -60);
  clip = before;
}

/** The X of `from` opens this window, or uncovers this file. The same link again takes it away. */
export function linkTo(from: string, to: string) {
  if (from === to) return;
  st().edit((l) => {
    const file = l.dateien.find((b) => b.id === to);
    if (file) {
      if (file.hinter === from) delete file.hinter;
      else file.hinter = from;
      return;
    }
    const a = l.dinge.find((d) => d.id === from),
      b = l.dinge.find((d) => d.id === to);
    if (!a || !b || isIcon(b)) return;
    relinked(l, () => {
      if (a.folgt === to) delete a.folgt;
      else {
        a.folgt = to;
        // it opens, so it starts closed
        b.offen = false;
      }
    });
  });
}

/** What the levels of a version are now, for `arrange`. */
function slotsOf(version: string): Slot[] {
  const grid = gridOf(st().files);
  return Object.entries(grid)
    .filter(([id]) => versionOf(id) === version)
    .map(([, c]) => ({ map: c.quellen[0], boss: c.boss }));
}

/** One more level at the end, the same as the first until it's changed, with the next boss there is. */
export function addLevel(version: string) {
  const slots = slotsOf(version);
  const bosses = useGameCode.getState().catalog!.bosse.map((b) => b.name);
  const boss = bosses[Math.min(slots.length, bosses.length - 1)];
  st().arrange(version, [...slots, { map: slots[0].map, boss }], slots.length + 1);
}

export function removeLevel(id: string) {
  const nr = numberOf(id);
  const slots = slotsOf(versionOf(id));
  slots.splice(nr - 1, 1);
  st().arrange(versionOf(id), slots, Math.min(nr, slots.length));
}

/** Changes places with the one `by` further down. */
export function moveLevel(id: string, by: 1 | -1) {
  const at = numberOf(id) - 1;
  const slots = slotsOf(versionOf(id));
  [slots[at], slots[at + by]] = [slots[at + by], slots[at]];
  st().arrange(versionOf(id), slots, at + by + 1);
  st().select(["end"]);
}

export function setBoss(id: string, boss: string) {
  const slots = slotsOf(versionOf(id));
  slots[numberOf(id) - 1].boss = boss;
  st().arrange(versionOf(id), slots, numberOf(id));
  st().select(["end"]);
}
