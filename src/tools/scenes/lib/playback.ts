import type { Script } from "./script";

/* Playing a scene like the game does (the fullscreen view): one line after another, following `jump`s to labels in the
   file and the picked choice's branch. Each step runs the lines up to the next one that takes time or waits:
   - a stop waits for a click: something said, a `menu`, a bare `pause`;
   - a transition (`scene/show/hide … with x`, a bare `with x`) or a timed `pause 1.0` plays, then the next step goes on
     by itself;
   - everything else (a `scene` without `with`, `play`, `$ …`, a label) happens at once, with the step it's in. */

/** Where the fullscreen view is in the scene: the lines run so far (0-based, in the order they ran), where the last step
 *  began in `path` (its lines play their transitions; the ones before only set up the stage), the path's length at each
 *  stop reached (going back returns to those), and `auto`: seconds until the next step goes on by itself (at least as
 *  long as the step's transitions take), null when it waits for a click. */
export type Playback = { path: number[]; start: number; stops: number[]; auto: number | null };

type Line = Script["parsed"][number];

const indentOf = (p: Line) => (p && p.kind !== "blank" ? p.indent : 0);

/** How long a line holds the scene up: null = until a click, a number = that long (0: its transition's length),
 *  undefined = not at all. */
function holdOf(p: Line): number | null | undefined {
  if (p?.kind === "say") return null;
  if (p?.kind !== "stmt") return undefined;
  const x = p.stmt;
  if (x.kind === "menu") return null;
  if (x.kind === "pause") return x.seconds ? +x.seconds : null;
  if (
    x.kind === "with" ||
    ((x.kind === "scene" || x.kind === "show" || x.kind === "hide") && x.with)
  )
    return 0;
  return undefined;
}

/** A line the game waits at for a click. */
const isStop = (p: Line) => holdOf(p) === null;

/** Starting at line `line` (1-based) as if the scene had run down to it in file order. */
export function playbackAt(line: number): Playback {
  return {
    path: Array.from({ length: line }, (_, i) => i),
    start: line,
    stops: [line],
    auto: null,
  };
}

/** Where the game first waits when it's started at line `line` (1-based), as the lines run by then. It starts at the
 *  last statement there or above, with the ones before done. When a transition or a timed pause comes first, it's what
 *  the game shows before that (`stops`: false). */
export function firstStop(s: Script, line: number) {
  const at = startAt(s, Math.min(line, s.parsed.length) - 1);
  const next = stepOn(s, playbackAt(at));
  if (!next) return { path: playbackAt(at + 1).path, stops: false };
  return next.auto === null
    ? { path: next.path, stops: true }
    : { path: next.path.slice(0, -1), stops: false };
}

/** The statement (0-based) at line `i` or the last one above it. A menu's caption and choices are part of the menu. */
function startAt(s: Script, i: number) {
  const written = (at: number) => {
    while (at > 0 && ["blank", "comment"].includes(s.parsed[at]?.kind ?? "blank")) at--;
    return Math.max(at, 0);
  };
  const at = written(i);
  if (s.parsed[at]?.kind === "choice") return Math.max(menuOf(s, at), 0);
  const above = written(at - 1);
  return s.parsed[at]?.kind === "say" && isStmt(s.parsed[above], "menu") ? above : at;
}

const isStmt = (p: Line, kind: string) => p?.kind === "stmt" && p.stmt.kind === kind;

function labelsOf(s: Script) {
  const labels = new Map<string, number>();
  s.parsed.forEach((p, i) => {
    if (p?.kind === "label") labels.set(p.name, i);
  });
  return labels;
}

/** The lines one step runs, from line `from` (0-based) on, and how long the last one holds the scene up. */
function runStep(s: Script, from: number) {
  const labels = labelsOf(s);
  const lines: number[] = [];
  let hold: number | null | undefined;
  let jumps = 0;
  /** Where the game goes after line `i` (0-based): a `jump` to a label in the file, else the next line. */
  const after = (i: number, p: Line) => {
    const target =
      p?.kind === "stmt" && p.stmt.kind === "jump" ? labels.get(p.stmt.target) : undefined;
    return target !== undefined && jumps++ < 100 ? target : i + 1;
  };
  for (let i = from; i < s.parsed.length && hold === undefined;) {
    const p = s.parsed[i];
    // another choice of the menu whose branch just ended: the game goes on after the menu
    if (p?.kind === "choice") {
      i = afterMenu(s, menuOf(s, i));
      continue;
    }
    if (isStmt(p, "return")) break;
    lines.push(i);
    hold = holdOf(p);
    i = after(i, p);
  }
  return { lines, hold };
}

/** The next step from where `play` is, with the choice on line `pick` (1-based) taken first if given; null when the
 *  scene is over or a menu waits for its pick. */
export function stepOn(s: Script, play: Playback, pick?: number): Playback | null {
  const path = pick === undefined ? play.path : [...play.path, pick - 1];
  const last = path.at(-1) ?? -1;
  if (pick === undefined && isStmt(s.parsed[last], "menu")) return null;
  const { lines, hold } = runStep(s, last + 1);
  // the end of the scene: what's left still happens, if anything does
  if (hold === undefined && !lines.some((i) => s.parsed[i]?.kind === "stmt")) return null;
  const next = [...path, ...lines];
  const auto = hold ?? null;
  return {
    path: next,
    start: play.path.length,
    stops: auto === null ? [...play.stops, next.length] : play.stops,
    auto,
  };
}

/** One stop back: the last one before where `play` is, else (before where the view opened) the stop above in the
 *  file. Nothing plays. Null at the top. */
export function stepBack(s: Script, play: Playback): Playback | null {
  const stops = play.stops.filter((n) => n < play.path.length);
  if (stops.length)
    return { path: play.path.slice(0, stops.at(-1)), start: stops.at(-1)!, stops, auto: null };
  for (let i = (play.path.at(-1) ?? 0) - 1; i >= 0; i--)
    if (isStop(s.parsed[i])) return playbackAt(i + 1);
  return null;
}

/** The choices on screen when the line in focus is a `menu:` or one of its choices: that menu's choices (1-based lines). */
export type Choices = { menu: number; items: { line: number; text: string }[] };

export function choicesAt(script: Script, line: number): Choices | null {
  const at = script.parsed[line - 1];
  const menu =
    at?.kind === "stmt" && at.stmt.kind === "menu"
      ? line - 1
      : at?.kind === "choice"
        ? menuOf(script, line - 1)
        : -1;
  if (menu < 0) return null;
  const indent = indentOf(script.parsed[menu]);
  const items: Choices["items"] = [];
  let level = -1;
  for (let i = menu + 1; i < afterMenu(script, menu); i++) {
    const p = script.parsed[i];
    if (p?.kind === "choice" && p.indent > indent && (level < 0 || p.indent === level)) {
      level = p.indent;
      items.push({ line: i + 1, text: script.lines[i].slice(p.from, p.to) });
    }
  }
  return { menu: menu + 1, items };
}

/** The `menu:` line (0-based) a choice on line `i` (0-based) belongs to, -1 if none. */
function menuOf(s: Script, i: number) {
  const at = s.parsed[i];
  if (at?.kind !== "choice") return -1;
  for (let j = i - 1; j >= 0; j--) {
    const p = s.parsed[j];
    if (p?.kind === "stmt" && p.stmt.kind === "menu" && p.indent < at.indent) return j;
  }
  return -1;
}

/** The first line (0-based) after menu `menu`'s block (the end of the file if it runs to there). */
function afterMenu(s: Script, menu: number) {
  if (menu < 0) return s.parsed.length;
  const indent = indentOf(s.parsed[menu]);
  let i = menu + 1;
  for (; i < s.parsed.length; i++) {
    const p = s.parsed[i];
    if (p && p.kind !== "blank" && p.kind !== "comment" && p.indent <= indent) break;
  }
  return i;
}
