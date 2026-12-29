/** Draws what the game says there is to see: the list from `spiel.malen()` (its kinds are explained in
 *  spiel/00_spiel.rpy), the same way engine/00_anzeige.rpy does it in Ren'Py. */

type Rect = [number, number, number, number];
type Pair = [string, string];
type Item =
  | ["bild", string, number, number, boolean, number]
  | ["text", string, number, number, number]
  | ["rechteck", string, number, number, number, number]
  | ["stueck", string, number, number, [number, number], number]
  | ["teil", string, number, number, Rect]
  | ["kopf", string, number, number, boolean, number, string | null]
  | ["riss", DrawList, [number, number, number, boolean][]]
  | ["schrift", string, number, number, Pair, number]
  | ["pixeltext", string, number, number, Pair, number]
  | ["getönt", string, number, number, string]
  | ["ausschnitt", DrawList, number, number, number, number];
export type DrawList = Item[];
export type Pictures = Map<string, ImageBitmap>;

type Ctx = CanvasRenderingContext2D | OffscreenCanvasRenderingContext2D;
type Img = ImageBitmap | OffscreenCanvas;

export const canvas2d = (w: number, h: number) => {
  const canvas = new OffscreenCanvas(w, h);
  return { canvas, ctx: canvas.getContext("2d")! };
};

const tinted = new WeakMap<ImageBitmap, Map<string, OffscreenCanvas>>();
/** The picture multiplied with a color, kept: the same few come every frame. */
function tint(img: ImageBitmap, color: string) {
  let of = tinted.get(img);
  if (!of) tinted.set(img, (of = new Map()));
  const known = of.get(color);
  if (known) return known;
  const { canvas, ctx } = canvas2d(img.width, img.height);
  ctx.drawImage(img, 0, 0);
  ctx.globalCompositeOperation = "multiply";
  ctx.fillStyle = color;
  ctx.fillRect(0, 0, img.width, img.height);
  ctx.globalCompositeOperation = "destination-in";
  ctx.drawImage(img, 0, 0);
  // colors that change all the time (the evening getting darker) must not pile up
  if (of.size > 40) of.clear();
  of.set(color, canvas);
  return canvas;
}

function flipped(ctx: Ctx, img: Img, x: number, y: number, h: boolean, v: boolean, alpha: number) {
  ctx.save();
  ctx.globalAlpha *= alpha;
  ctx.translate(h ? x + img.width : x, v ? y + img.height : y);
  ctx.scale(h ? -1 : 1, v ? -1 : 1);
  ctx.drawImage(img, 0, 0);
  ctx.restore();
}

/** Text with its top left corner at x, y; `under`: copies below it, as [color, dx, dy]. */
function text(
  ctx: Ctx,
  what: string,
  font: string,
  x: number,
  y: number,
  color: string,
  under: [string, number, number][],
) {
  ctx.font = font;
  const base = y + ctx.measureText(what).fontBoundingBoxAscent;
  for (const [c, dx, dy] of under) {
    ctx.fillStyle = c;
    ctx.fillText(what, x + dx, base + dy);
  }
  ctx.fillStyle = color;
  ctx.fillText(what, x, base);
}

const AROUND = [-1, 0, 1]
  .flatMap((dx) => [-1, 0, 1].map((dy) => [dx, dy]))
  .filter(([a, b]) => a || b);

/** Horizontal strips of the finished picture, each moved to the side or upside down. */
function torn(
  ctx: Ctx,
  list: DrawList,
  strips: [number, number, number, boolean][],
  pics: Pictures,
  w: number,
  h: number,
) {
  const whole = canvas2d(w, h);
  draw(whole.ctx, list, pics, w, h);
  const head = canvas2d(w, h);
  flipped(head.ctx, whole.canvas, 0, 0, false, true, 1);
  for (const [from, high, by, turned] of strips)
    // what goes out on the left comes in again on the right
    for (const x of by ? [by, by > 0 ? by - w : by + w] : [0])
      ctx.drawImage(turned ? head.canvas : whole.canvas, 0, from, w, high, x, from, w, high);
}

/** One picture of the game on the screen. What the last one left goes first: the list doesn't cover every spot. */
export function drawFrame(ctx: Ctx, list: DrawList, pics: Pictures) {
  ctx.fillStyle = "#000";
  ctx.fillRect(0, 0, ctx.canvas.width, ctx.canvas.height);
  draw(ctx, list, pics);
}

function draw(ctx: Ctx, list: DrawList, pics: Pictures, w = 1920, h = 1080) {
  for (const it of list) {
    switch (it[0]) {
      case "rechteck": {
        const [, color, x, y, b, hh] = it;
        ctx.fillStyle = color;
        if (b > 0) ctx.fillRect(Math.trunc(x), Math.trunc(y), Math.trunc(b), Math.trunc(hh));
        break;
      }
      case "text": {
        const [, what, x, y, size] = it;
        const d = Math.max(3, Math.floor(size / 15));
        text(ctx, what, `${size}px XpText`, x, y, "#fff", [["#000", d, d]]);
        break;
      }
      case "schrift": {
        const [, what, x, y, [color, shadow], alpha] = it;
        ctx.save();
        ctx.globalAlpha *= alpha;
        text(ctx, what, "27px ClippyPixel", x, y, color, [[shadow, 3, 3]]);
        ctx.restore();
        break;
      }
      case "pixeltext": {
        const [, what, x, y, [color, edge], n] = it;
        text(
          ctx,
          what,
          `${27 * n}px ClippyPixel`,
          x,
          y,
          color,
          AROUND.map(([dx, dy]) => [edge, dx * 3 * n, dy * 3 * n]),
        );
        break;
      }
      case "ausschnitt": {
        const [, inner, x, y, b, hh] = it;
        ctx.save();
        ctx.beginPath();
        ctx.rect(x, y, b, hh);
        ctx.clip();
        draw(ctx, inner, pics, w, h);
        ctx.restore();
        break;
      }
      case "riss":
        torn(ctx, it[1], it[2], pics, w, h);
        break;
      default:
        picture(ctx, it, pics);
    }
  }
}

type PictureItem = Extract<Item, ["bild" | "stueck" | "teil" | "kopf" | "getönt", ...unknown[]]>;

/** The kinds that are (a part of) one picture. One that isn't there (no Git LFS) is left out. */
function picture(ctx: Ctx, it: PictureItem, pics: Pictures) {
  const img = pics.get(it[1]);
  if (!img) return;
  const x = Math.trunc(it[2]),
    y = Math.trunc(it[3]);
  switch (it[0]) {
    case "bild":
      if (it[4] || it[5] !== 1) flipped(ctx, img, x, y, it[4], false, it[5]);
      else ctx.drawImage(img, x, y);
      break;
    case "kopf":
      flipped(ctx, it[6] ? tint(img, it[6]) : img, x, y, it[4], true, it[5]);
      break;
    case "getönt":
      ctx.drawImage(tint(img, it[4]), x, y);
      break;
    case "stueck": {
      const [from, b] = it[4];
      ctx.save();
      ctx.globalAlpha *= it[5];
      if (b > 0) ctx.drawImage(img, from, 0, b, img.height, x, y, b, img.height);
      ctx.restore();
      break;
    }
    case "teil": {
      const [ax, ay, b, h] = it[4];
      if (b > 0 && h > 0) ctx.drawImage(img, ax, ay, b, h, x, y, b, h);
    }
  }
}
