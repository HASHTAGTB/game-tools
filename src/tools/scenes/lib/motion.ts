import type { Manifest } from "@/shared/lib/manifest";
import type { Script } from "./script";
import type { Stmt } from "./statements";

/** How the preview plays a scene's transitions (`with dissolve`, `scene … with fade`, `show … with easeinright`,
 *  `with vpunch` …): what each one looks like, and which ones run when the cursor moves from one line to a later one. */

type Side = "left" | "right" | "top" | "bottom";

/** One transition, as the preview plays it. Times in seconds. */
export type Motion =
  | { kind: "dissolve"; d: number }
  /** to a colour, hold, back out of it (the whole screen changes while it's covered) */
  | { kind: "fade"; out: number; hold: number; in: number; color: string }
  /** a sprite slides in from / out to a side (`ease…` eases, `move…` doesn't) */
  | { kind: "slide"; side: Side; d: number; ease: boolean }
  /** sprites that change place glide there (`move`, `ease`) */
  | { kind: "move"; d: number; ease: boolean }
  | { kind: "zoom"; d: number }
  | { kind: "wipe"; side: Side; d: number }
  | { kind: "punch"; axis: "x" | "y" };

const WIPE_SIDE: Record<string, Side> = { right: "right", left: "left", up: "top", down: "bottom" };

/** What a name like `dissolve` or `slow_fade` does: the game's own `define`s first (Fade(…), Dissolve(…), a dict of
 *  layers), then Ren'Py's built-ins. Unknown ones dissolve. */
function motionOf(name: string, m: Manifest | null): Motion {
  const def = m?.transitionDefs[name];
  return (def && definedMotion(def)) || builtinMotion(name);
}

/** A game's own `define x = Fade(…)` / `Dissolve(…)`. */
function definedMotion(def: string): Motion | null {
  const f = /^Fade\(\s*([\d.]+)\s*,\s*([\d.]+)\s*,\s*([\d.]+)(?:.*?color\s*=\s*"([^"]+)")?/.exec(
    def,
  );
  if (f) return { kind: "fade", out: +f[1], hold: +f[2], in: +f[3], color: f[4] ?? "#000" };
  const d = /Dissolve\(\s*([\d.]+)/.exec(def);
  return d ? { kind: "dissolve", d: +d[1] } : null;
}

/** Ren'Py's own transitions by name. */
const BUILTIN: Record<string, Motion> = {
  fade: { kind: "fade", out: 0.5, hold: 0, in: 0.5, color: "#000" },
  vpunch: { kind: "punch", axis: "y" },
  hpunch: { kind: "punch", axis: "x" },
  move: { kind: "move", d: 0.5, ease: false },
  ease: { kind: "move", d: 0.5, ease: true },
  pixellate: { kind: "dissolve", d: 1 },
  blinds: { kind: "dissolve", d: 1 },
  squares: { kind: "dissolve", d: 1 },
};

function builtinMotion(name: string): Motion {
  if (Object.hasOwn(BUILTIN, name)) return { ...BUILTIN[name] };
  let x = /^(ease|move)(?:in|out)(right|left|top|bottom)$/.exec(name);
  if (x) return { kind: "slide", side: x[2] as Side, d: 0.5, ease: x[1] === "ease" };
  x = /^wipe(right|left|up|down)$/.exec(name);
  if (x) return { kind: "wipe", side: WIPE_SIDE[x[1]], d: 1 };
  if (name.startsWith("zoom")) return { kind: "zoom", d: 0.5 };
  return { kind: "dissolve", d: 0.5 };
}

/** How long it takes, capped (`cap` seconds) like the text crawl's pauses so the side preview never stalls. */
export function lengthOf(x: Motion | null, cap = 2): number {
  if (!x) return 0;
  const t = x.kind === "fade" ? x.out + x.hold + x.in : x.kind === "punch" ? 0.3 : x.d;
  return Math.min(t, cap);
}

/** What changed between two lines and how it's shown: the background, sprites that came, went, changed their look or
 *  moved, a fade over all of it, a shake. A change written without a transition is in the lists with null (it just
 *  happens). `id` is different for every cue, so the preview knows to play it. */
export type Cue = {
  id: number;
  background?: Motion | null;
  enter: Record<string, Motion | null>;
  exit: Record<string, Motion | null>;
  look: Record<string, Motion | null>;
  move: Record<string, Motion | null>;
  fade: Extract<Motion, { kind: "fade" }> | null;
  punch: "x" | "y" | null;
  /** how long until it has all played (the textbox waits for it, like the game does) */
  length: number;
};

let ids = 0;

/** The transitions that play going from line `from` to line `to` (1-based, `to` after `from`): every statement after
 *  `from`, or after the last line of dialogue before `to` if that's later (a jump far down plays what leads into the
 *  line, not everything on the way), up to and including `to`, the last change to each thing winning. A bare `with x` line applies to what changed
 *  since the last line of dialogue (or the last `with`) without a transition of its own, as in Ren'Py. */
export function cueBetween(s: Script, from: number, to: number, m: Manifest | null): Cue {
  let start = from;
  for (let i = Math.min(to, s.parsed.length) - 2; i >= from; i--)
    if (s.parsed[i]?.kind === "say") {
      start = i + 1;
      break;
    }
  return cueOver(
    s,
    Array.from({ length: Math.min(to, s.parsed.length) }, (_, i) => i),
    start,
    m,
  );
}

/** Working out a cue, one statement after another. */
type CueRun = {
  cue: Cue;
  /** what's on screen, so a show can tell coming on from changing look or place */
  on: Map<string, { attrs: string[]; at: string | null }>;
  /** changes waiting for a `with` line: [the list it's in, the key] */
  pending: [Record<string, Motion | null> | "bg", string][];
  m: Manifest | null;
};

const motionIn = (r: CueRun, w: string | undefined) => (w ? motionOf(w, r.m) : null);

/** A fade or a shake covers the whole cue. */
function applyAll(cue: Cue, x: Motion | null) {
  if (x?.kind === "fade") cue.fade = x;
  if (x?.kind === "punch") cue.punch = x.axis;
}

type StmtOf<K extends Stmt["kind"]> = Extract<Stmt, { kind: K }>;

function sceneStep(r: CueRun, x: StmtOf<"scene">, live: boolean) {
  const { cue } = r;
  if (live) {
    for (const tag of r.on.keys()) {
      cue.exit[tag] = motionIn(r, x.with);
      r.pending.push([cue.exit, tag]);
    }
    cue.background = motionIn(r, x.with);
    r.pending.push(["bg", ""]);
    applyAll(cue, motionIn(r, x.with));
  }
  r.on.clear();
}

function showStep(r: CueRun, x: StmtOf<"show">, live: boolean) {
  const { cue } = r;
  const old = r.on.get(x.tag);
  const now = {
    attrs: x.attrs.length ? x.attrs : (old?.attrs ?? []),
    at: x.at ?? old?.at ?? null,
  };
  r.on.set(x.tag, now);
  if (!live) return;
  const w = motionIn(r, x.with);
  const moved = !!old && old.at !== now.at;
  const list = !old ? cue.enter : moved ? cue.move : cue.look;
  list[x.tag] = w;
  if (!old) delete cue.exit[x.tag];
  if (moved && old.attrs.join(" ") !== now.attrs.join(" ")) cue.look[x.tag] = w;
  if (!x.with) r.pending.push([list, x.tag]);
  applyAll(cue, w);
}

function hideStep(r: CueRun, x: StmtOf<"hide">, live: boolean) {
  const { cue } = r;
  if (live && r.on.has(x.tag)) {
    cue.exit[x.tag] = motionIn(r, x.with);
    delete cue.enter[x.tag];
    if (!x.with) r.pending.push([cue.exit, x.tag]);
    applyAll(cue, motionIn(r, x.with));
  }
  r.on.delete(x.tag);
}

/** A bare `with` line: the changes waiting for one take it. */
function withStep(r: CueRun, x: StmtOf<"with">, live: boolean) {
  if (!live) return;
  const w = motionOf(x.with, r.m);
  for (const [list, key] of r.pending) {
    if (list === "bg") r.cue.background = w;
    else list[key] = w;
  }
  r.pending = [];
  applyAll(r.cue, w);
}

const STEP: { [K in Stmt["kind"]]?: (r: CueRun, x: StmtOf<K>, live: boolean) => void } = {
  scene: sceneStep,
  show: showStep,
  hide: hideStep,
  with: withStep,
};

/** The transitions the lines in `path` (0-based, in the order they ran) play from its `start`th on; the ones before only
 *  set up what's on screen. `exact`: as long as they really take (the fullscreen view plays the game's timing). */
export function cueOver(
  s: Script,
  path: number[],
  start: number,
  m: Manifest | null,
  exact = false,
): Cue {
  const cue: Cue = {
    id: ++ids,
    enter: {},
    exit: {},
    look: {},
    move: {},
    fade: null,
    punch: null,
    length: 0,
  };
  const run: CueRun = { cue, on: new Map(), pending: [], m };
  path.forEach((line, i) => {
    const p = s.parsed[line];
    if (p?.kind === "say") run.pending = [];
    else if (p?.kind === "stmt") STEP[p.stmt.kind]?.(run, p.stmt as never, i >= start);
  });

  const cap = exact ? Infinity : 2;
  const all = [
    cue.background ?? null,
    ...Object.values(cue.enter),
    ...Object.values(cue.exit),
    ...Object.values(cue.look),
    ...Object.values(cue.move),
  ];
  cue.length = Math.max(
    lengthOf(cue.fade, cap),
    cue.punch ? 0.3 : 0,
    ...all.map((x) => lengthOf(x, cap)),
  );
  return cue;
}

/** What line `line` (1-based) plays if it's written with transition `w` instead ("" = none). */
export function cueWith(s: Script, line: number, w: string, m: Manifest | null): Cue {
  const p = s.parsed[line - 1];
  if (p?.kind !== "stmt" || !("with" in p.stmt)) return STILL;
  const parsed = s.parsed.slice();
  parsed[line - 1] = { ...p, stmt: { ...p.stmt, with: w || undefined } as typeof p.stmt };
  return cueBetween({ ...s, parsed }, line - 1, line, m);
}

/** The cue where nothing plays (moving back up, or typing). */
export const STILL: Cue = {
  id: 0,
  enter: {},
  exit: {},
  look: {},
  move: {},
  fade: null,
  punch: null,
  length: 0,
};
