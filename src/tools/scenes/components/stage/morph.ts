import type { GameLayout } from "@/shared/lib/gameLayout";

/* The fullscreen view grows out of the side Preview and goes back into it: what's measured there, the game's
   textbox look, and mixing the two. */

/** The textbox's look as CSS lengths in game pixels (px; `--fill` in %): the box's place; its border, corner, fill and
 *  pattern tile (the `.say-box` variables, index.css); the name tab's place, size, padding and corner (`--tab-clip`:
 *  its bottom edge below the box's top, where it's cut). */
export type BoxVars = {
  box: Record<"left" | "top" | "width" | "height", number>;
  look: Record<"--bw" | "--br" | "--fill" | "--tile-w" | "--tile-h", number>;
  tab: Record<
    | "left"
    | "top"
    | "--tab-clip"
    | "font-size"
    | "line-height"
    | "--tab-r"
    | "--tab-minw"
    | "--tab-pt"
    | "--tab-pr"
    | "--tab-pb"
    | "--tab-pl",
    number
  >;
};

/** The side textbox's text in game pixels: where it starts in the box (inside its border and padding), its wrap width,
 *  font, size, line height and outline. */
export type SideText = {
  x: number;
  y: number;
  w: number;
  size: number;
  line: number;
  font: string;
  weight: string;
  stroke: number;
};
export type SideBox = BoxVars & { text: SideText };

/** The side Preview on screen: its screen in page pixels (`r`, its inner corner, in game pixels) and its textbox (game
 *  pixels, from the screen's corner; null: none shown). */
export type SideLook = {
  stage: { x: number; y: number; w: number; h: number; r: number };
  box: SideBox | null;
};

/** The game's look of the box (its textbox images in assets/gui and `make_textbox_bg` in core/gui/say.rpy): a 6px white
 *  border with ~24px corners, the colour at `cc` (80%) over the screen, the pattern icons at ~42px (the side box's tile
 *  has them at 30px, so it's scaled up from index.css's 120×72 tile). The namebox's corners are 12px. */
const LOOK = { bw: 6, br: 24, fill: 80, tile: 42 / 30, tabR: 12 };

/** The game's textbox, namebox and look (the say window's box; the namebox at its place, cut at the box's top). */
export function gameBox(layout: GameLayout): BoxVars {
  const tb = layout.textbox,
    nb = layout.namebox;
  return {
    box: { left: tb.x, top: tb.y, width: tb.w, height: tb.h },
    look: {
      "--bw": LOOK.bw,
      "--br": LOOK.br,
      "--fill": LOOK.fill,
      "--tile-w": 120 * LOOK.tile,
      "--tile-h": 72 * LOOK.tile,
    },
    tab: {
      left: nb.x - tb.x,
      top: nb.bottom - tb.y,
      "--tab-clip": nb.bottom - tb.y,
      "font-size": layout.name.size,
      "line-height": layout.name.line,
      "--tab-r": LOOK.tabR,
      "--tab-minw": nb.minW,
      "--tab-pt": nb.pad.t,
      "--tab-pr": nb.pad.r,
      "--tab-pb": nb.pad.b,
      "--tab-pl": nb.pad.l,
    },
  };
}

/** `a` at `v` 0, `b` at 1. */
export const mixBox = (a: BoxVars, b: BoxVars, v: number): BoxVars => ({
  box: mix(a.box, b.box, v),
  look: mix(a.look, b.look, v),
  tab: mix(a.tab, b.tab, v),
});
function mix<K extends string>(a: Record<K, number>, b: Record<K, number>, v: number) {
  const out = {} as Record<K, number>;
  for (const k in b) out[k] = a[k] + (b[k] - a[k]) * v;
  return out;
}

/** Sets the lengths on the element. */
export function paint(el: HTMLElement | null, vars: Record<string, number>) {
  if (el)
    for (const [prop, n] of Object.entries(vars))
      el.style.setProperty(prop, `${n}${prop === "--fill" ? "%" : "px"}`);
}

const px = (v: string) => parseFloat(v) || 0;

/** The side Preview's screen (inside its border, where GameScreen scales the game's screen to) and textbox (`box`:
 *  the element holding `.say-tab`, `.say-box` and `.say-text`), read from the DOM, so it's right whatever index.css and
 *  the Preview give them. */
export function measureSide(
  screen: HTMLElement,
  box: HTMLElement | null,
  layout: GameLayout,
): SideLook {
  const r = screen.getBoundingClientRect();
  const x = r.left + screen.clientLeft,
    y = r.top + screen.clientTop,
    k = screen.clientWidth / layout.w;
  const corner = Math.max(0, px(getComputedStyle(screen).borderTopLeftRadius) - screen.clientLeft);
  return {
    stage: { x, y, w: screen.clientWidth, h: screen.clientHeight, r: corner / k },
    box: box && boxOf(box, x, y, k),
  };
}

/** The textbox in game pixels (`k` page pixels each), from the screen's corner (`x0`, `y0`, page pixels). */
function boxOf(el: HTMLElement, x0: number, y0: number, k: number): SideBox | null {
  const b = el.querySelector<HTMLElement>(".say-box"),
    p = el.querySelector<HTMLElement>(".say-text"),
    tab = el.querySelector<HTMLElement>(".say-tab");
  if (!b || !p) return null;
  const r = b.getBoundingClientRect(),
    pr = p.getBoundingClientRect(),
    bs = getComputedStyle(b),
    ps = getComputedStyle(p);
  const [tileW = 120, tileH = 72] = (getComputedStyle(b, "::before").maskSize || "")
    .split(" ")
    .map(px);
  const ts = tab && getComputedStyle(tab),
    tr = tab?.getBoundingClientRect();
  const g = (n: number) => n / k;
  const size = px(ps.fontSize),
    tabTop = g(tr ? tr.bottom - r.top : 4);
  return {
    box: { left: g(r.left - x0), top: g(r.top - y0), width: g(r.width), height: g(r.height) },
    look: {
      "--bw": g(px(bs.borderTopWidth)),
      "--br": g(px(bs.borderTopLeftRadius)),
      "--fill": 100,
      "--tile-w": g(tileW),
      "--tile-h": g(tileH),
    },
    tab: {
      left: g(tr ? tr.left - r.left : 16),
      top: tabTop,
      "--tab-clip": tabTop,
      "font-size": g(ts ? px(ts.fontSize) : 16),
      "line-height": g(ts ? px(ts.lineHeight) || px(ts.fontSize) : 16),
      "--tab-r": g(ts ? px(ts.borderTopLeftRadius) : 12),
      "--tab-minw": 0,
      "--tab-pt": g(ts ? px(ts.paddingTop) : 6),
      "--tab-pr": g(ts ? px(ts.paddingRight) : 14),
      "--tab-pb": g(ts ? px(ts.paddingBottom) : 4),
      "--tab-pl": g(ts ? px(ts.paddingLeft) : 14),
    },
    text: {
      x: g(pr.left - r.left + px(ps.paddingLeft)),
      y: g(pr.top - r.top + px(ps.paddingTop)),
      w: g(pr.width - px(ps.paddingLeft) - px(ps.paddingRight)),
      size: g(size),
      line: g(px(ps.lineHeight) || size * 1.7),
      font: ps.fontFamily,
      weight: ps.fontWeight,
      stroke: g(px(ps.webkitTextStrokeWidth)),
    },
  };
}
