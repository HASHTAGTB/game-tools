import type { Script } from "./script";
import type { Stmt } from "./statements";

/** What's on screen at a line of the script, worked out by playing the lines before it: in file order (no jumps
 *  followed, `playScript`), or along the lines the fullscreen view ran (`stageAlong`). The background, who's shown where, whose point of view, the music, the date. For the preview and the checks. */

export type Sprite = { tag: string; attrs: string[]; at: string | null };

export type Stage = {
  background: string | null;
  sprites: Sprite[];
  /** the POV character (`$ narrator = x_n`) */
  pov: string | null;
  music: string | null;
  date: string | null;
  time: string | null;
  /** who said the last line (null: narration); an `extend` line goes on in their voice */
  speaker: string | null;
  /** the phone is on screen (`phone on` / `phone open` until `phone off`) */
  phone: boolean;
};

export const EMPTY_STAGE: Stage = {
  background: null,
  sprites: [],
  pov: null,
  music: null,
  date: null,
  time: null,
  speaker: null,
  phone: false,
};

/** The stage after each line: `stages[i]` is how it looks once line i (0-based) has run. */
export function playScript(s: Script): Stage[] {
  let st = EMPTY_STAGE;
  return s.parsed.map((p) => (st = stageAfter(st, p)));
}

/** The stage once the lines in `path` (0-based, in the order they ran) have run. */
export const stageAlong = (s: Script, path: number[]) =>
  path.reduce((st, i) => stageAfter(st, s.parsed[i]), EMPTY_STAGE);

type StmtOf<K extends Stmt["kind"]> = Extract<Stmt, { kind: K }>;

/** A show: a new sprite joins, one already there keeps what the line doesn't say (its look, its place). */
function show(st: Stage, x: StmtOf<"show">): Stage {
  const old = st.sprites.find((sp) => sp.tag === x.tag);
  const next: Sprite = {
    tag: x.tag,
    attrs: x.attrs.length ? x.attrs : (old?.attrs ?? []),
    at: x.at ?? old?.at ?? null,
  };
  return {
    ...st,
    sprites: old ? st.sprites.map((sp) => (sp === old ? next : sp)) : [...st.sprites, next],
  };
}

/** What each statement does to the stage (the ones not here leave it as it is). */
const STAGE_STEP: { [K in Stmt["kind"]]?: (st: Stage, x: StmtOf<K>) => Stage } = {
  scene: (st, x) => ({ ...st, background: x.image, sprites: [] }),
  show,
  hide: (st, x) => ({ ...st, sprites: st.sprites.filter((sp) => sp.tag !== x.tag) }),
  pov: (st, x) => ({ ...st, pov: x.who }),
  play: (st, x) => (x.channel === "music" ? { ...st, music: x.name } : st),
  stop: (st, x) => (x.channel === "music" ? { ...st, music: null } : st),
  date: (st, x) => ({ ...st, date: x.date, time: x.time ?? st.time }),
  time: (st, x) => ({ ...st, time: x.time }),
  phone: (st, x) => (st.phone !== (x.action !== "off") ? { ...st, phone: x.action !== "off" } : st),
};

/** The stage once line `p` has run on stage `st`. */
function stageAfter(st: Stage, p: Script["parsed"][number]): Stage {
  if (p?.kind === "say")
    return p.who !== "extend" && p.who !== st.speaker ? { ...st, speaker: p.who } : st;
  if (p?.kind !== "stmt") return st;
  const step = STAGE_STEP[p.stmt.kind] as ((st: Stage, x: Stmt) => Stage) | undefined;
  return step ? step(st, p.stmt) : st;
}

type Position = { name: string; params?: Record<string, number>; props?: Record<string, number> };

/** Ren'Py's own transforms (renpy/common/00definitions.rpy), for names the game doesn't define itself. Without an `at`
 *  a sprite shown for the first time gets `default`: zoom 1, standing at the bottom centre. */
const BUILTIN: Record<string, { x: number; y: number; zoom: number }> = {
  default: { x: 0.5, y: 1, zoom: 1 },
  center: { x: 0.5, y: 1, zoom: 1 },
  left: { x: 0, y: 1, zoom: 1 },
  right: { x: 1, y: 1, zoom: 1 },
  truecenter: { x: 0.5, y: 0.5, zoom: 1 },
  top: { x: 0.5, y: 0, zoom: 1 },
  topleft: { x: 0, y: 0, zoom: 1 },
  topright: { x: 1, y: 0, zoom: 1 },
};
/** Before the game's files are read: what core/transitions.rpy defines. */
const FALLBACK: Position[] = [
  { name: "center", props: { zoom: 0.575, xalign: 0.5, yalign: 1 } },
  { name: "left", props: { zoom: 0.575, xalign: 0.3, yalign: 1 } },
  { name: "right", props: { zoom: 0.575, xalign: 0.7, yalign: 1 } },
  { name: "small", props: { zoom: 0.475, xalign: 0.5, yalign: 1 } },
];

/** Where a position puts a sprite, as Ren'Py works it out: `x`/`y` its xalign/yalign (0 left/top … 1 right/bottom),
 *  `zoom` its zoom, `scale` that zoom next to the game's `center` (1 = the usual size). */
export function placeOf(at: string | null, positions: Position[] = []) {
  const all = positions.length ? positions : FALLBACK;
  const usual = all.find((p) => p.name === "center")?.props?.zoom ?? 1;
  const from = (v: Record<string, number> = {}, d = BUILTIN.default) => {
    const zoom = v.zoom ?? d.zoom;
    return {
      x: v.xalign ?? v.xpos ?? d.x,
      y: v.yalign ?? v.ypos ?? d.y,
      zoom,
      scale: zoom / usual,
    };
  };
  if (!at) return from();
  const m = /^(\w+)\((.*)\)$/.exec(at);
  if (m) {
    const def = all.find((p) => p.name === m[1]);
    const args = Object.fromEntries(
      m[2]
        .split(",")
        .map((a) => a.split("=").map((t) => t.trim()))
        .filter((a) => a.length === 2)
        .map(([k, v]) => [k, +v]),
    );
    return from({ ...def?.props, ...def?.params, ...args });
  }
  const p = all.find((p) => p.name === at);
  return p
    ? from(p.props, BUILTIN[at] ?? BUILTIN.default)
    : from({}, BUILTIN[at] ?? BUILTIN.default);
}

/** What a scene uses, for the stage cards' shelves and counts: backgrounds and music tracks (in the order they come,
 *  repeats kept out), the looks each character is shown in ("casual happy"), and the days it plays on (`set_date`
 *  statements and dates in its labels, `sc_2025_04_07_mon`). */
export type SceneUses = {
  backgrounds: string[];
  music: string[];
  looks: Record<string, string[]>;
  dates: string[];
};

export function usesIn(s: Script, labels: Iterable<string> = []): SceneUses {
  const bgs = new Set<string>(),
    music = new Set<string>(),
    dates = new Set<string>(),
    looks: Record<string, Set<string>> = {};
  for (const p of s.parsed) {
    if (p?.kind !== "stmt") continue;
    const x = p.stmt;
    if (x.kind === "scene") bgs.add(x.image);
    else if (x.kind === "play" && x.channel === "music") music.add(x.name);
    else if (x.kind === "show" && x.attrs.length)
      (looks[x.tag] ??= new Set()).add(x.attrs.join(" "));
    else if (x.kind === "date" && /^\d{4}-\d{2}-\d{2}$/.test(x.date)) dates.add(x.date);
  }
  for (const l of labels) {
    const m = /(\d{4})_(\d{2})_(\d{2})/.exec(l);
    if (m) dates.add(`${m[1]}-${m[2]}-${m[3]}`);
  }
  return {
    backgrounds: [...bgs],
    music: [...music],
    dates: [...dates].sort(),
    looks: Object.fromEntries(Object.entries(looks).map(([k, v]) => [k, [...v]])),
  };
}
