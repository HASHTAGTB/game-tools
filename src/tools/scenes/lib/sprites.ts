import type { Manifest } from "@/shared/lib/game";
import { TOOLS_DIR } from "@/shared/lib/workspace";
import { keyedFile } from "./keyedFile";

/** Sprites as the show card picks them. Files are `name_outfit_expression[_pose].ext`: `_` separates the fields and
 *  words inside a field are joined with "-" (`rin_casual_confused-blush_arms-crossed`). The game declares each file
 *  with underscores as spaces, so that is `show rin casual confused-blush arms-crossed`. The expression is always
 *  there: a pose picked before any expression gets `NO_EXPR`, or the pose would be read as the expression. */
export const NO_EXPR = "neutral";

export type Look = {
  /** everything after the outfit, as the show statement writes it ("happy arms crossed") */
  look: string;
  expr: string;
  /** "" for the plain pose */
  pose: string;
  /** the file in assets/ */
  file: string | null;
};

export function splitLook(look: string): { expr: string; pose: string } {
  const [expr = "", ...pose] = look.split(/\s+/).filter(Boolean);
  return { expr, pose: pose.join(" ") };
}
export const joinLook = (expr: string, pose: string) =>
  [expr || (pose ? NO_EXPR : ""), pose].filter(Boolean).join(" ");
/** A name typed for an expression or pose: one attribute, words joined with "-". */
export const oneWord = (s: string) =>
  s
    .trim()
    .toLowerCase()
    .split(/[\s_]+/)
    .filter(Boolean)
    .join("-");

/** Splits what a show statement has after the outfit. If its first word is no expression of the outfit but is one of
 *  its poses (`show rin casual arms-crossed`, written before the rule above), it's the pose with no expression. */
export function splitLookIn(looks: Look[], text: string): { expr: string; pose: string } {
  const sp = splitLook(text);
  if (sp.pose || !sp.expr || looks.some((l) => l.expr === sp.expr)) return sp;
  return looks.some((l) => l.pose === sp.expr) ? { expr: "", pose: sp.expr } : sp;
}

/** Every look of `tag` in `outfit`, as the game has them. */
export function looksOf(m: Manifest | null, tag: string, outfit: string): Look[] {
  return (m?.sprites[tag]?.[outfit] ?? []).map((look) => ({
    look,
    ...splitLook(look),
    file: m?.imageFiles[`${tag} ${outfit} ${look}`] ?? null,
  }));
}
export const outfitsOf = (m: Manifest | null, tag: string) => Object.keys(m?.sprites[tag] ?? {});
/** The poses in `looks`, the plain one ("") first. */
export const posesOf = (looks: Look[]) =>
  [...new Set(looks.map((l) => l.pose))].sort((a, b) =>
    a === "" ? -1 : b === "" ? 1 : a.localeCompare(b),
  );
/** "" → "no pose", "arms crossed" stays */
export const poseLabel = (pose: string) => pose.replaceAll("-", " ") || "no pose";

// ---------------------------------------------------------------- face boxes (.game-tools/sprites.json)

/** Where a face sits in a character's sprites, as fractions of the image: left edge, top edge, width. The box is
 *  square in pixels (its height in fractions is w × width / height). Set by hand in the show card. */
export type FaceBox = { x: number; y: number; w: number };
export const SPRITES_PATH = `${TOOLS_DIR}/sprites.json`;
/** Until a character's box is set: about where the head of a standing full-body sprite is. */
export const DEFAULT_FACE: FaceBox = { x: 0.36, y: 0.06, w: 0.28 };

/** Keys: the tag ("rin") for every pose, "rin/arms crossed" for one pose. */
export const faceKey = (tag: string, pose: string) => (pose ? `${tag}/${pose}` : tag);

const round = (n: number) => Math.round(n * 10000) / 10000;
/** `{ version: 1, faces: { key: box } }` */
export const useFaces = keyedFile<FaceBox>(SPRITES_PATH, "faces", (b) => ({
  x: round(b.x),
  y: round(b.y),
  w: round(b.w),
}));

/** The box for a pose: its own, else the character's, else the default. */
export function faceOf(faces: Record<string, FaceBox>, tag: string, pose: string): FaceBox {
  return faces[faceKey(tag, pose)] ?? faces[tag] ?? DEFAULT_FACE;
}

/** CSS that shows the face box of an image (natural size w×h, at `url`) in a square of `size` px. */
export function faceCss(
  url: string,
  box: FaceBox,
  w: number,
  h: number,
  size: number,
): React.CSSProperties {
  const bw = size / box.w,
    bh = bw * (h / w);
  return {
    backgroundImage: `url("${url}")`,
    backgroundSize: `${bw}px ${bh}px`,
    backgroundPosition: `${-box.x * bw}px ${-box.y * bh}px`,
    backgroundRepeat: "no-repeat",
  };
}
