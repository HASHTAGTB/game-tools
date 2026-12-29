import type { Selected } from "../state";
import { canvas2d, type Pictures } from "./draw";
import type { Catalog, GameVersion, Look, Problem, Sight, Way } from "./game";
import { isIcon, roomStart, type Blatt, type Ding, type Level, type Room } from "./level";
import {
  dingBox,
  fileBox,
  HEIGHT,
  TAG_WIDTH,
  TAGS,
  tagsOf,
  xSpot,
  type Box,
  type Stamp,
  type View,
} from "./view";

/** Paints the board: the level with the game's own pictures, and over it what only the editor knows (links, jumps,
 *  selection, holes, tags). */

export type Scene = {
  level: Level;
  catalog: Catalog;
  version: GameVersion;
  room: Room;
  pictures: Pictures;
  view: View;
  size: { w: number; h: number };
  selection: Selected;
  problems: Problem[];
  /** What Clippy gets to from where he was put; null: he isn't on the board, or on his way. */
  sight: Sight | null;
  /** The way to the one of them under the pointer. */
  way: Way | null;
  /** The pointer is on the shadow at its end. */
  onShadow: boolean;
  /** He's on his way: this many pictures into it. */
  jump: { way: Way; at: number } | null;
  /** A new thing under the pointer. */
  ghost: { stamp: Stamp; x: number; hoch: number } | null;
  marquee: Box | null;
  /** A link being dragged out of a window's X. */
  link: { from: Ding; x: number; y: number } | null;
};

const C = {
  ink: "#2b2826",
  paper: "#faf5ef",
  caramel: "#c4956a",
  coral: "#e38c7e",
  butter: "#e3d07e",
  blue: "#7e9be3",
  green: "#9bd08a",
  violet: "#b49cf0",
};

type Ctx = CanvasRenderingContext2D;

/** The look at this place: the version's, or that of the last world border before it. */
const lookNameAt = (l: Level, v: GameVersion, x: number) =>
  l.welten.findLast(([from]) => x >= from)?.[1] ?? v.look;

const halves = new WeakMap<ImageBitmap, OffscreenCanvas>();
/** The picture at half its size: enough behind things, and it stays smooth when small. */
function half(img: ImageBitmap) {
  let h = halves.get(img);
  if (!h) {
    const { canvas, ctx } = canvas2d(Math.ceil(img.width / 2), Math.ceil(img.height / 2));
    ctx.drawImage(img, 0, 0, canvas.width, canvas.height);
    halves.set(img, (h = canvas));
  }
  return h;
}

/** From here on (until the next restore) level x and the screen's pixels line up: what this returns is on a whole one.
 *  Else a line shows where two pictures meet. */
function wholePixels(ctx: Ctx) {
  const { a: k, e, f } = ctx.getTransform();
  ctx.setTransform(k, 0, 0, k, Math.round(e), f);
  return (x: number) => Math.round(x * k) / k;
}

/** A world's background from a to b: each of its pictures again and again, as far apart as in the game. */
function wallpaper(ctx: Ctx, look: Look, pics: Pictures, a: number, b: number) {
  ctx.save();
  const whole = wholePixels(ctx);
  ctx.beginPath();
  ctx.rect(a, 0, b - a, HEIGHT);
  ctx.clip();
  for (const { bild, x, y, spiegel, alle } of look.hintergrund) {
    const img = pics.get(bild);
    if (!img) continue;
    for (let at = x + Math.ceil((a - x - img.width) / alle) * alle; at < b; at += alle) {
      const [from, to] = [whole(at), whole(at + img.width)];
      ctx.save();
      ctx.translate(spiegel ? to : from, y);
      ctx.scale(spiegel ? -1 : 1, 1);
      ctx.drawImage(half(img), 0, 0, to - from, img.height);
      ctx.restore();
    }
  }
  ctx.restore();
}

function background(ctx: Ctx, s: Scene, from: number, to: number) {
  const { level, catalog, version, pictures } = s;
  const edges = [0, ...level.welten.map(([x]) => x), level.ende];
  ctx.save();
  const whole = wholePixels(ctx);
  for (let i = 0; i + 1 < edges.length; i++) {
    const a = whole(Math.max(edges[i], from)),
      b = whole(Math.min(edges[i + 1], to));
    if (b <= a) continue;
    const name = i ? level.welten[i - 1][1] : version.look;
    const look = catalog.looks[name];
    if (!look) continue;
    wallpaper(ctx, look, pictures, a, b);
    // things in front should stand out
    ctx.fillStyle = "rgba(43,40,38,.32)";
    ctx.fillRect(a, 0, b - a, catalog.BODEN);
    const bar = pictures.get(look.taskbar);
    if (bar) ctx.drawImage(bar, 1000, 0, 4, 72, a, catalog.BODEN, b - a, 72);
  }
  ctx.restore();
}

const dashed = (ctx: Ctx, b: Box, color: string, px: number, dash = 8) => {
  ctx.save();
  ctx.strokeStyle = color;
  ctx.lineWidth = 2 * px;
  ctx.setLineDash([dash * px, (dash * px) / 1.5]);
  ctx.strokeRect(b.x, b.y, b.w, b.h);
  ctx.restore();
};
const outline = (ctx: Ctx, b: Box, color: string, px: number, out = 3) => {
  ctx.strokeStyle = color;
  ctx.lineWidth = 2 * px;
  ctx.strokeRect(b.x - out * px, b.y - out * px, b.w + 2 * out * px, b.h + 2 * out * px);
};

/** Its picture in the look of the world it's in; a plain box if there is none. */
function dingPicture(ctx: Ctx, s: Scene, d: Omit<Ding, "id">, b: Box) {
  const look = s.catalog.looks[lookNameAt(s.level, s.version, d.x)];
  const icon = isIcon(d);
  const img = look && s.pictures.get(look[icon ? "icon" : "fenster"][d.bild]);
  if (img) {
    ctx.translate(b.x - (icon ? look.versatz : 0), b.y + (d.haengt ? img.height : 0));
    ctx.scale(1, d.haengt ? -1 : 1);
    ctx.drawImage(img, 0, 0);
  } else {
    ctx.fillStyle = C.blue;
    ctx.fillRect(b.x, b.y, b.w, b.h);
  }
}

function ding(ctx: Ctx, s: Scene, d: Omit<Ding, "id">, px: number, alpha = 1) {
  const b = dingBox(d, s.catalog);
  const hidden = d.offen === false || d.sichtbar === false;
  ctx.save();
  ctx.globalAlpha = alpha * (hidden ? 0.45 : 1);
  dingPicture(ctx, s, d, b);
  ctx.restore();
  if (hidden) dashed(ctx, b, C.paper, px);
  if (d.art === "BugIcon") dashed(ctx, b, C.violet, px, 5);
  if (d.weit) {
    dashed(ctx, { ...b, x: b.x + b.w, w: d.weit }, C.blue, px);
    arrow(ctx, b.x + b.w, b.y + b.h / 2, b.x + b.w + d.weit, b.y + b.h / 2, C.blue, px);
  }
}

function file(ctx: Ctx, s: Scene, f: Pick<Blatt, "x" | "hoch" | "hinter">, px: number) {
  const [edge, paper, corner, lines] = s.catalog.looks[lookNameAt(s.level, s.version, f.x)]
    ?.datei ?? [C.ink, C.paper, C.blue, C.blue];
  const { x, y, w, h } = fileBox(f, s.catalog);
  ctx.fillStyle = edge;
  ctx.fillRect(x - 3, y - 3, w + 6, h + 6);
  ctx.fillStyle = paper;
  ctx.fillRect(x, y, w, h);
  ctx.fillStyle = corner;
  ctx.fillRect(x + 24, y, 12, 12);
  ctx.fillStyle = lines;
  for (const k of [9, 18, 27, 36]) ctx.fillRect(x + 6, y + k, k > 12 ? 24 : 15, 3);
  // behind a window: the game hides it, here it has to be seen
  if (f.hinter) dashed(ctx, { x: x - 6, y: y - 6, w: w + 12, h: h + 12 }, C.butter, px, 5);
}

function hole(ctx: Ctx, from: number, to: number, y: number, px: number, on: boolean) {
  ctx.fillStyle = "#000";
  ctx.fillRect(from, y, to - from, HEIGHT - y);
  ctx.fillStyle = on ? C.caramel : C.coral;
  ctx.fillRect(from, y, 4 * px, HEIGHT - y);
  ctx.fillRect(to - 4 * px, y, 4 * px, HEIGHT - y);
  if (on) ctx.fillRect(from, y, to - from, 3 * px);
}

function arrow(ctx: Ctx, x: number, y: number, tx: number, ty: number, color: string, px: number) {
  const a = Math.atan2(ty - y, tx - x);
  ctx.strokeStyle = ctx.fillStyle = color;
  ctx.lineWidth = 2.5 * px;
  ctx.beginPath();
  ctx.moveTo(x, y);
  ctx.lineTo(tx - Math.cos(a) * 9 * px, ty - Math.sin(a) * 9 * px);
  ctx.stroke();
  ctx.beginPath();
  ctx.moveTo(tx, ty);
  for (const side of [-0.45, 0.45])
    ctx.lineTo(tx - Math.cos(a + side) * 12 * px, ty - Math.sin(a + side) * 12 * px);
  ctx.fill();
}

function links(ctx: Ctx, s: Scene, px: number) {
  const { level, catalog } = s;
  const byId = new Map(level.dinge.map((d) => [d.id, d]));
  for (const d of level.dinge) {
    const to = d.folgt && byId.get(d.folgt);
    if (!to) continue;
    const a = xSpot(d, catalog),
      b = dingBox(to, catalog);
    arrow(ctx, a.x, a.y, b.x + Math.min(60, b.w / 4), b.y + 30, C.blue, px);
  }
  for (const f of level.dateien) {
    const from = f.hinter && byId.get(f.hinter);
    if (!from) continue;
    const a = xSpot(from, catalog),
      b = fileBox(f, catalog);
    arrow(ctx, a.x, a.y, b.x + b.w / 2, b.y + b.h / 2, C.butter, px);
  }
}

/** How he gets off, by the game's names. */
const WAYS: Record<Way["art"], [label: string, color: string]> = {
  sprung: ["Jump", C.paper],
  x: ["Off the X", "#ff9a86"],
  knall: ["Explosion", "#ffd95e"],
  fahrt: ["Ride, then jump", "#9dbbff"],
  bug: ["Upside down", C.violet],
};

type Pose = "steh" | "hoch" | "fall" | "ruf";
function clippy(ctx: Ctx, s: Scene, x: number, hoch: number, pose: Pose, kopf: boolean, alpha = 1) {
  const look = s.catalog.clippys[s.version.clippy];
  const img = s.pictures.get(look.bilder[pose]);
  if (!img) return;
  ctx.save();
  ctx.globalAlpha = alpha;
  if (kopf) {
    ctx.translate(x - look.links, s.catalog.BODEN - hoch - look.kopf + img.height);
    ctx.scale(1, -1);
  } else ctx.translate(x - look.links, s.catalog.BODEN - hoch - look.oben);
  ctx.drawImage(img, 0, 0);
  ctx.restore();
}

/** Everything one move takes him to stays lit, the rest goes dark. */
function targets(ctx: Ctx, s: Scene, sight: Sight, px: number) {
  const { level, catalog, view, size } = s;
  ctx.fillStyle = "rgba(20,16,26,.64)";
  ctx.fillRect(view.x, view.y, size.w * px, size.h * px);
  const lit = new Set([...sight.ziele, sight.an?.replace("^", "")]);
  // a window that opens on the way is there by then
  for (const d of level.dinge) if (lit.has(d.id)) ding(ctx, s, { ...d, offen: undefined }, px);
  for (const f of level.dateien) if (sight.dateien.includes(f.id)) file(ctx, s, f, px);
  // where he can come down: on top of things, or under them
  const thick = 4 * px;
  ctx.fillStyle = C.paper;
  for (const [a, b, hoch, under] of sight.landen)
    ctx.fillRect(a, catalog.BODEN - hoch - (under ? thick : 0), b - a, thick);
}

/** The way as a trail of big pixels, the same time between any two: close together is slow. */
function trail(ctx: Ctx, s: Scene, way: Way, px: number) {
  const { BODEN, KOPF } = s.catalog;
  const [, color] = WAYS[way.art];
  const side = Math.max(7, 4 * px);
  // his feet, which are at the top when he's upside down
  const feet = (hoch: number) => BODEN - hoch - (way.kopf ? KOPF : 0);
  const dots = way.punkte.filter((_, i) => i > 1 && i % 2 === 0);
  const [x0, y0] = way.punkte[0];
  for (let x = way.ab; x < x0 - 24; x += 45) dots.unshift([x, y0]);
  for (const [out, c] of [
    [2 * px, "#1b1917"],
    [0, color],
  ] as const) {
    ctx.fillStyle = c;
    for (const [x, hoch] of dots)
      ctx.fillRect(x - side / 2 - out, feet(hoch) - side / 2 - out, side + 2 * out, side + 2 * out);
  }
}

/** Where the pointer's way ends: his shadow, and how he gets there. */
function shadow(ctx: Ctx, s: Scene, way: Way, px: number) {
  const [x, hoch] = way.punkte.at(-1)!;
  const { BODEN, KOPF } = s.catalog;
  const [label, color] = WAYS[way.art];
  ctx.fillStyle = color;
  ctx.fillRect(x - 48, BODEN - hoch - (way.kopf ? KOPF : 0), 96, 5 * px);
  clippy(ctx, s, x, hoch, "steh", way.kopf, s.onShadow ? 1 : 0.6);
  ctx.font = `700 ${13 * px}px Nunito, sans-serif`;
  ctx.textBaseline = "middle";
  const w = ctx.measureText(label).width + 14 * px,
    h = 22 * px;
  const y = way.kopf ? BODEN - hoch + 26 : BODEN - hoch - KOPF - 40 - h;
  ctx.fillStyle = "#211f1d";
  ctx.beginPath();
  ctx.roundRect(x - w / 2, y, w, h, 6 * px);
  ctx.fill();
  ctx.fillStyle = color;
  ctx.fillText(label, x - w / 2 + 7 * px, y + h / 2 + px);
  ctx.textBaseline = "alphabetic";
}

function jumping(ctx: Ctx, s: Scene, px: number) {
  if (!s.jump) return;
  const { way, at } = s.jump;
  trail(ctx, s, way, px);
  const i = Math.max(0, Math.min(way.punkte.length - 1, at));
  const [x, hoch] = way.punkte[i];
  const next = way.punkte[Math.min(way.punkte.length - 1, i + 1)][1];
  // at < 0: he's still riding
  const from = at < 0 ? x + at * RIDE : x;
  clippy(
    ctx,
    s,
    from,
    hoch,
    at < 0 ? "steh" : next > hoch !== way.kopf ? "hoch" : "fall",
    way.kopf,
  );
}
/** How far a ride takes him in one picture of the way there. */
export const RIDE = 8;

function sightLines(ctx: Ctx, s: Scene, px: number) {
  const { sight, way } = s;
  if (!sight) return;
  if (!sight.luft) targets(ctx, s, sight, px);
  if (way) {
    trail(ctx, s, way, px);
    shadow(ctx, s, way, px);
  }
  clippy(
    ctx,
    s,
    sight.x,
    sight.hoch,
    sight.luft ? "fall" : "steh",
    sight.kopf,
    sight.luft ? 0.6 : 1,
  );
}

function marks(ctx: Ctx, s: Scene, px: number) {
  const { level, catalog, selection } = s;
  const bad = new Map(s.problems.flatMap((p) => p.ids.map((id) => [id, p.level] as const)));
  const boxes: [string, Box][] = [
    ...level.dinge.map((d): [string, Box] => [d.id, dingBox(d, catalog)]),
    ...level.dateien.map((f): [string, Box] => [f.id, fileBox(f, catalog)]),
  ];
  for (const [id, b] of boxes) {
    const wrong = bad.get(id);
    if (wrong && !s.sight) dashed(ctx, b, wrong === "error" ? C.coral : C.butter, px * 1.5, 6);
    if (selection.includes(id)) outline(ctx, b, C.paper, px * 1.3);
  }
}

/** The dot on the selected window's X: drag it onto what the X opens or uncovers. */
function handle(ctx: Ctx, s: Scene, px: number) {
  const d = pickedWindow(s.level, s.version, s.selection);
  if (!d) return;
  const { x, y } = xSpot(d, s.catalog);
  ctx.fillStyle = C.blue;
  ctx.strokeStyle = C.paper;
  ctx.lineWidth = 2 * px;
  ctx.beginPath();
  ctx.arc(x, y, 8 * px, 0, Math.PI * 2);
  ctx.fill();
  ctx.stroke();
}

/** The one selected window, if its X works. */
export const pickedWindow = (l: Level, v: GameVersion, sel: Selected) =>
  sel.length === 1 && v.kann.includes("x")
    ? l.dinge.find((d) => d.id === sel[0] && !isIcon(d))
    : undefined;

/** What the game itself puts there, not to be moved: Clippy at the start, and where the boss wakes up. */
function fromTheGame(ctx: Ctx, s: Scene, px: number) {
  const { level, catalog } = s;
  const wakes = level.ende - s.room.weckt;
  ctx.fillStyle = "rgba(227,140,126,.10)";
  const from = roomStart(level, s.room);
  ctx.fillRect(from, 0, level.ende - from, catalog.BODEN);
  dashed(ctx, { x: wakes, y: 0, w: 0, h: catalog.BODEN }, "rgba(227,140,126,.7)", px);
  ctx.fillStyle = C.coral;
  ctx.font = `600 ${12 * px}px Nunito, sans-serif`;
  ctx.fillText("boss wakes up", wakes + 8 * px, (TAGS + 16) * px + Math.max(0, s.view.y));
  if (!s.sight && !s.jump) clippy(ctx, s, 180, 0, "steh", false);
}

function ghost(ctx: Ctx, s: Scene, px: number) {
  if (!s.ghost) return;
  const { stamp, x, hoch } = s.ghost;
  if (stamp.kind === "ding") ding(ctx, s, { ...stamp.ding, x, hoch }, px, 0.7);
  else if (stamp.kind === "file") file(ctx, s, { x, hoch }, px);
  else hole(ctx, x, x + NEW_HOLE, s.catalog.BODEN, px, true);
}
export const NEW_HOLE = 900;

/** The lines through the whole level (where a world begins, the end) and their tags in the top strip. */
function tags(ctx: Ctx, s: Scene) {
  const { level, view, selection, size } = s;
  ctx.font = "600 12px Nunito, sans-serif";
  ctx.textBaseline = "middle";
  for (const t of tagsOf(level, s.catalog)) {
    const x = (t.x - view.x) * view.z,
      end = t.sel === "end";
    if (x < -TAG_WIDTH || x > size.w + TAG_WIDTH) continue;
    const w = end ? TAG_WIDTH / 2 : TAG_WIDTH;
    ctx.fillStyle = selection.includes(t.sel) ? C.paper : C.caramel;
    ctx.fillRect(x - 1, 0, 2, size.h);
    ctx.fillRect(end ? x - w : x, 0, w, TAGS);
    ctx.fillStyle = C.ink;
    ctx.fillText(t.label, (end ? x - w : x) + 8, TAGS / 2 + 1);
  }
}

/** The level as it looks while Clippy rides a window: that one is where it took him. */
function whileRiding({ level, sight, jump }: Scene): Level {
  const ride = jump
    ? jump.way.fahrt && {
        id: jump.way.fahrt.id,
        hin: jump.way.fahrt.hin + Math.min(0, jump.at) * RIDE,
      }
    : sight && { id: sight.an.replace("^", ""), hin: sight.hin };
  if (!ride?.hin) return level;
  const dinge = level.dinge.map((d) =>
    d.id === ride.id ? { ...d, x: d.x + ride.hin, weit: (d.weit ?? 0) - ride.hin } : d,
  );
  return { ...level, dinge };
}

export function paint(ctx: Ctx, scene: Scene, dpr: number) {
  const s = { ...scene, level: whileRiding(scene) };
  const { level, catalog, view, size } = s;
  const px = 1 / view.z;
  ctx.setTransform(1, 0, 0, 1, 0, 0);
  ctx.fillStyle = C.ink;
  ctx.fillRect(0, 0, size.w * dpr, size.h * dpr);
  const k = view.z * dpr;
  ctx.setTransform(k, 0, 0, k, -view.x * k, -view.y * k);
  const from = view.x,
    to = view.x + size.w * px;

  background(ctx, s, from - px, to + px);
  for (const [i, [a, b]] of level.loecher.entries())
    hole(ctx, a, b, catalog.BODEN, px, s.selection.includes(`hole:${i}`));
  fromTheGame(ctx, s, px);
  // the game's order: from left to right, files in front of windows (those behind one are shown anyway)
  for (const d of [...level.dinge].sort((a, b) => a.x - b.x))
    if (d.x < to + 200 && d.x + 700 + (d.weit ?? 0) > from) ding(ctx, s, d, px);
  for (const f of level.dateien) if (f.x > from - 60 && f.x < to + 60) file(ctx, s, f, px);
  if (!s.sight && !s.jump) links(ctx, s, px);
  sightLines(ctx, s, px);
  jumping(ctx, s, px);
  marks(ctx, s, px);
  handle(ctx, s, px);
  ghost(ctx, s, px);
  if (s.link) {
    const a = xSpot(s.link.from, catalog);
    arrow(ctx, a.x, a.y, s.link.x, s.link.y, C.blue, px);
  }
  if (s.marquee) {
    ctx.fillStyle = "rgba(126,155,227,.18)";
    ctx.fillRect(s.marquee.x, s.marquee.y, s.marquee.w, s.marquee.h);
    dashed(ctx, s.marquee, C.blue, px, 5);
  }
  ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
  tags(ctx, s);
}

/** The taskbar on the strip, in px: with the holes in it, also inside the frame around what the board shows. */
const FLOOR = 5;
/** One stretch of the level for the strip below the board, filling this canvas: the world's picture, and small what's in
 *  it. `top`: this much of the canvas stays free above that. */
export function paintStretch(
  ctx: Ctx,
  {
    level,
    catalog,
    pictures,
    selection,
  }: Pick<Scene, "level" | "catalog" | "pictures" | "selection">,
  { look: name, from, to, boss }: { look: string; from: number; to: number; boss: boolean },
  top: number,
  dpr: number,
) {
  const w = ctx.canvas.width / dpr,
    h = ctx.canvas.height / dpr;
  ctx.setTransform(1, 0, 0, 1, 0, 0);
  ctx.clearRect(0, 0, ctx.canvas.width, ctx.canvas.height);
  const look = catalog.looks[name];
  // a world the game's code doesn't have stays empty
  if (look) {
    const k = (h * dpr) / 420;
    ctx.setTransform(k, 0, 0, k, 0, -430 * k);
    wallpaper(ctx, look, pictures, 0, (w * dpr) / k);
  }
  ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
  // things in front should stand out
  ctx.fillStyle = "rgba(43,40,38,.25)";
  ctx.fillRect(0, 0, w, h);
  if (boss) {
    ctx.fillStyle = "rgba(227,140,126,.3)";
    ctx.fillRect(0, 0, w, h);
  }
  const kx = w / (to - from),
    ky = (h - top) / HEIGHT;
  const across = (x: number) => (x - from) * kx;
  ctx.fillStyle = C.blue;
  ctx.fillRect(0, h - FLOOR, w, FLOOR);
  ctx.fillStyle = "#000";
  for (const [a, b] of level.loecher) ctx.fillRect(across(a), h - FLOOR, (b - a) * kx, FLOOR);
  for (const d of level.dinge) {
    const b = dingBox(d, catalog);
    ctx.fillStyle = selection.includes(d.id) ? C.paper : isIcon(d) ? C.butter : "#b9c7ec";
    ctx.fillRect(across(b.x), top + b.y * ky, Math.max(2, b.w * kx), Math.max(2, b.h * ky));
  }
}
