import { create } from "zustand";
import type { Catalog, Spot } from "./game";
import { isIcon, type Blatt, type Ding, type Level } from "./level";

/** Where the board looks, and what is where on it. Two ways to say where something is: in the level (x from the left,
 *  `hoch` above the taskbar, as the game counts) and on the picture (`y` from the top of the game's screen). */

export type View = { x: number; y: number; z: number };

/** What's about to be put on the board: a new thing that follows the pointer. */
export type Stamp =
  | { kind: "ding"; ding: Omit<Ding, "id" | "x" | "hoch"> }
  | { kind: "file" }
  | { kind: "hole" };

type BoardState = {
  view: View;
  size: { w: number; h: number };
  stamp: Stamp | null;
  /** The pointer in the level, null while it's not over the board. */
  pointer: { x: number; hoch: number } | null;
  /** Clippy, to see where he can get to; `held`: he hangs under the pointer. */
  clippy: (Spot & { held: boolean }) | null;
  /** The left button is down on the board: the page stays as it is until it's up again. */
  dragging: boolean;
  set: (s: Partial<Omit<BoardState, "set" | "goTo">>) => void;
  /** Scrolls so that x is in the middle. */
  goTo: (x: number) => void;
};
export const useBoard = create<BoardState>()((set, get) => ({
  view: { x: -120, y: 0, z: 0 },
  size: { w: 0, h: 0 },
  stamp: null,
  pointer: null,
  clippy: null,
  dragging: false,
  set,
  goTo: (x) => {
    const { view, size } = get();
    set({ view: { ...view, x: x - size.w / view.z / 2 } });
  },
}));

export const HEIGHT = 1080;
const FILE = { w: 36, h: 45 };
const MARGIN = 300;
/** This much of a level is in sight when the tool opens (a bit more than the game's screen). */
const FIRST_LOOK = 2400;

/** The view kept over the level: between "all of it" and 2x, never past its ends. */
export function clampView(v: View, size: { w: number; h: number }, ende: number): View {
  if (!size.w) return v;
  const fit = size.h / HEIGHT;
  const z = Math.min(
    2,
    Math.max(
      Math.min(fit, size.w / (ende + 2 * MARGIN)),
      v.z || Math.min(fit, size.w / FIRST_LOOK),
    ),
  );
  const across = size.w / z,
    down = size.h / z;
  return {
    z,
    x:
      across >= ende + 2 * MARGIN
        ? (ende - across) / 2
        : Math.min(ende + MARGIN - across, Math.max(-MARGIN, v.x)),
    // lower than the picture: in the middle
    y: down >= HEIGHT ? (HEIGHT - down) / 2 : Math.min(HEIGHT - down, Math.max(0, v.y)),
  };
}

export type Box = { x: number; y: number; w: number; h: number };
export const inBox = (b: Box, x: number, y: number) =>
  x >= b.x && x <= b.x + b.w && y >= b.y && y <= b.y + b.h;
export const overlap = (a: Box, b: Box) =>
  a.x < b.x + b.w && b.x < a.x + a.w && a.y < b.y + b.h && b.y < a.y + a.h;

export const sizeOf = (d: Pick<Ding, "art" | "bild">, c: Catalog) =>
  c.masse[isIcon(d) ? "icon" : "fenster"][d.bild] ?? [96, 144];

/** What he can stand on, on the picture. An icon's picture (with its name) is wider than that. */
export function dingBox(d: Omit<Ding, "id">, c: Catalog): Box {
  const [w, h] = sizeOf(d, c);
  return { x: d.x, y: c.BODEN - d.hoch, w, h };
}
export const fileBox = (b: Pick<Blatt, "x" | "hoch">, c: Catalog): Box => ({
  x: b.x - FILE.w / 2,
  y: c.BODEN - b.hoch - FILE.h,
  ...FILE,
});
/** Where something selected begins and ends along the level. */
export function spanOf(l: Level, c: Catalog, sel: string): [number, number] | null {
  const ding = l.dinge.find((d) => d.id === sel);
  const file = l.dateien.find((f) => f.id === sel);
  if (ding || file) {
    const b = ding ? dingBox(ding, c) : fileBox(file!, c);
    return [b.x, b.x + b.w];
  }
  const [kind, i] = sel.split(":");
  if (kind === "hole") return l.loecher[Number(i)] ?? null;
  const x = kind === "end" ? l.ende : l.welten[Number(i)]?.[0];
  return x === undefined ? null : [x, x];
}
/** The middle of a window's X. */
export const xSpot = (d: Ding, c: Catalog) => {
  const b = dingBox(d, c);
  return { x: b.x + b.w - 34, y: b.y + 28 };
};

export type Hit =
  | { kind: "thing"; id: string }
  | { kind: "x"; id: string }
  | { kind: "hole"; i: number; part: "from" | "to" | "all" }
  | { kind: "world"; i: number }
  | { kind: "end" };

/** Height of the strip at the top with the tags of the world border and the end, in screen px. */
export const TAGS = 24;
export const tagsOf = (l: Level, c: Catalog) => [
  ...l.welten
    .map(([x, look], i) => ({ sel: `world:${i}`, x, label: c.looks[look]?.name ?? look }))
    .filter((t) => t.x > 0),
  { sel: "end", x: l.ende, label: "End" },
];
export const TAG_WIDTH = 124;

function tagAt(l: Level, c: Catalog, v: View, sx: number): Hit | null {
  // the last one is drawn on top
  const t = tagsOf(l, c).findLast(({ sel, x }) => {
    const at = (x - v.x) * v.z;
    return sel === "end" ? sx <= at && sx >= at - TAG_WIDTH / 2 : sx >= at && sx <= at + TAG_WIDTH;
  });
  if (!t) return null;
  if (t.sel === "end") return { kind: "end" };
  return { kind: "world", i: Number(t.sel.split(":")[1]) };
}

function holeAt(l: Level, x: number, edge: number): Hit | null {
  for (const [i, [from, to]] of l.loecher.entries()) {
    if (Math.abs(x - from) < edge) return { kind: "hole", i, part: "from" };
    if (Math.abs(x - to) < edge) return { kind: "hole", i, part: "to" };
    if (x > from && x < to) return { kind: "hole", i, part: "all" };
  }
  return null;
}

/** What's under a point of the board (screen px), the front one first. `picked`: the window whose X can be dragged. */
export function hitAt(
  l: Level,
  c: Catalog,
  v: View,
  sx: number,
  sy: number,
  picked?: Ding,
): Hit | null {
  if (sy < TAGS) {
    const tag = tagAt(l, c, v, sx);
    if (tag) return tag;
  }
  const x = sx / v.z + v.x,
    y = sy / v.z + v.y;
  if (picked) {
    const s = xSpot(picked, c);
    if (Math.hypot(s.x - x, s.y - y) < Math.max(24, 12 / v.z)) return { kind: "x", id: picked.id };
  }
  const file = l.dateien.findLast((b) => inBox(fileBox(b, c), x, y));
  if (file) return { kind: "thing", id: file.id };
  if (y > c.BODEN) return holeAt(l, x, 10 / v.z);
  const inOrder = [...l.dinge].sort((a, b) => a.x - b.x);
  const ding = inOrder.findLast((d) => inBox(dingBox(d, c), x, y));
  return ding ? { kind: "thing", id: ding.id } : null;
}
