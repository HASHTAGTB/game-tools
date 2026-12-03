import { tokenize, type Tok } from "./renpyText";

/** Ren'Py syntax colouring, for the raw boxes and the source view. Pure: lines in, coloured spans out.
 *
 *  Works line by line, the way Ren'Py reads a script: a line starts with a statement (`show`, `jump`, `$`, a speaker
 *  …) and its words mean something by position (`show` is followed by image words until `at`/`with`/`as`). Lines
 *  under `python:` and after `$` are Python. Strings show their text tags (`{w=0.3}`) and interpolations (`[name]`). */

type TokClass =
  /** a statement (`show`, `label`, `$`) / a word inside one (`at`, `with`, `fadein`) */
  | "kw"
  | "kw2"
  /** a label name after `label`/`jump`/`call` */
  | "name"
  /** image words after `scene`/`show`/`hide` */
  | "img"
  | "str"
  | "tag"
  | "var"
  | "esc"
  | "num"
  | "com"
  | "op"
  /** the speaker of a line (coloured like the character) */
  | "who";

export type Span = { from: number; to: number; tok: TokClass; color?: string };

/** Statements a Ren'Py line can start with (the game's own included: `pov` via $, `time`, `phone`, `chat`). */
const STMT = new Set([
  "label",
  "jump",
  "call",
  "return",
  "pass",
  "menu",
  "scene",
  "show",
  "hide",
  "with",
  "play",
  "stop",
  "queue",
  "pause",
  "define",
  "default",
  "image",
  "init",
  "python",
  "screen",
  "transform",
  "style",
  "translate",
  "window",
  "nvl",
  "voice",
  "camera",
  "if",
  "elif",
  "else",
  "while",
  "for",
  "time",
  "phone",
  "chat",
  "react",
  "extend",
  "layeredimage",
  "testcase",
  "use",
  "add",
  "text",
  "textbutton",
  "button",
  "imagebutton",
  "vbox",
  "hbox",
  "frame",
  "fixed",
  "grid",
  "key",
  "on",
  "action",
  "parallel",
  "block",
  "contains",
  "choice",
  "repeat",
  "linear",
  "ease",
  "easein",
  "easeout",
  "pause",
]);
/** Words that mean something inside a statement. */
const CLAUSE = new Set([
  "at",
  "with",
  "as",
  "if",
  "behind",
  "onlayer",
  "zorder",
  "expression",
  "fadein",
  "fadeout",
  "loop",
  "noloop",
  "if_changed",
  "from",
  "in",
  "not",
  "and",
  "or",
  "is",
  "log",
  "on",
  "off",
  "open",
  "early",
  "hide",
  "screen",
  "nopredict",
  "volume",
]);
const IMAGE_STMT = new Set(["scene", "show", "hide"]);
const LABEL_STMT = new Set(["label", "jump", "call"]);
const PY_KW = new Set([
  "and",
  "as",
  "assert",
  "async",
  "await",
  "break",
  "class",
  "continue",
  "def",
  "del",
  "elif",
  "else",
  "except",
  "False",
  "finally",
  "for",
  "from",
  "global",
  "if",
  "import",
  "in",
  "is",
  "lambda",
  "None",
  "nonlocal",
  "not",
  "or",
  "pass",
  "raise",
  "return",
  "True",
  "try",
  "while",
  "with",
  "yield",
]);

/** `whoColor(id)`: a speaker's colour, or null when the word isn't a character (then it's not coloured as one). */
export function highlight(lines: string[], whoColor: (id: string) => string | null): Span[][] {
  /** the indent of the `python:` line whose block we're in, or -1 */
  let py = -1;
  return lines.map((text) => {
    const t = text.trimStart();
    const ind = text.length - t.length;
    if (!t) return [];
    if (py >= 0 && ind <= py) py = -1;
    if (py >= 0) return line(text, ind, "py", whoColor);
    const out = line(text, ind, "renpy", whoColor);
    if (/(^|\s)python(\s+\w+)?\s*:\s*(#.*)?$/.test(t)) py = ind;
    return out;
  });
}

const isWord = (c: string) => /[A-Za-z0-9_]/.test(c);

/** Reading one line: where it is, and what the words so far say the next one means. */
type LineRead = {
  text: string;
  i: number;
  /** words seen so far on this line (Ren'Py mode), to tell what a word means by its place */
  n: number;
  /** the statement the line starts with */
  head: string;
  /** image words follow (`show` until `at`/`with`/`as`) */
  images: boolean;
  /** the rest is Python */
  py: boolean;
  push: (from: number, to: number, tok: TokClass, color?: string) => void;
  whoColor: (id: string) => string | null;
};

/** Statements whose rest is a Python expression (`define`/`default`: only after their `=`). */
const PY_AFTER = new Set(["if", "elif", "while", "for", "define", "default"]);

function line(
  text: string,
  start: number,
  mode: "renpy" | "py",
  whoColor: (id: string) => string | null,
): Span[] {
  const out: Span[] = [];
  const r: LineRead = {
    text,
    i: start,
    n: 0,
    head: "",
    images: false,
    py: mode === "py",
    push: (from, to, tok, color) => {
      if (to > from) out.push({ from, to, tok, color });
    },
    whoColor,
  };
  while (r.i < text.length) {
    const c = text[r.i];
    if (c === " " || c === "\t") r.i++;
    else if (c === "#") {
      r.push(r.i, text.length, "com");
      break;
    } else if (c === '"' || c === "'" || c === "`") {
      r.i = string(text, r.i, r.push);
      r.n++;
    } else if (/[0-9]/.test(c) || (c === "." && /[0-9]/.test(text[r.i + 1] ?? ""))) readNumber(r);
    else if (isWord(c)) readWord(r);
    else if (c === "$" && r.n === 0 && !r.py) {
      r.push(r.i, r.i + 1, "kw");
      r.py = true;
      r.i++;
      r.n++;
    } else readOther(r, c);
  }
  return out;
}

function readNumber(r: LineRead) {
  const m = /^\d*\.?\d+(?:e[+-]?\d+)?/i.exec(r.text.slice(r.i))!;
  r.push(r.i, r.i + m[0].length, "num");
  r.i += m[0].length;
  r.n++;
}

function readWord(r: LineRead) {
  const { text, i } = r;
  let j = i;
  while (j < text.length && isWord(text[j])) j++;
  const w = text.slice(i, j);
  const after = text.slice(j).trimStart();
  if (r.py) {
    if (PY_KW.has(w)) r.push(i, j, "kw2");
  } else if (r.n === 0) firstWord(r, w, after, j);
  else laterWord(r, w, j);
  // `define x = …`, `default x = …`: Python after the =
  if ((r.head === "define" || r.head === "default") && after.startsWith("=")) r.py = true;
  r.i = j;
  r.n++;
}

/** The line's first word: a statement (unless it's assigned to), or a speaker before a string. */
function firstWord(r: LineRead, w: string, after: string, j: number) {
  if (STMT.has(w) && !(after.startsWith("=") && !after.startsWith("=="))) {
    r.push(r.i, j, "kw");
    r.head = w;
    r.images = IMAGE_STMT.has(w);
    // the rest of these is a Python expression
    if (PY_AFTER.has(w)) r.py = w !== "define" && w !== "default";
  } else if (after.startsWith('"') || after.startsWith("'")) {
    const col = r.whoColor(w);
    r.push(r.i, j, "who", col ?? undefined);
  }
}

/** A word after the first: what it is depends on the statement and its place. */
function laterWord(r: LineRead, w: string, j: number) {
  const { i, head } = r;
  if (r.images && !CLAUSE.has(w)) r.push(i, j, "img");
  else if ((head === "play" || head === "queue") && r.n >= 2 && !CLAUSE.has(w)) r.push(i, j, "img");
  else if (LABEL_STMT.has(head) && r.n === 1 && w !== "expression" && w !== "screen")
    r.push(i, j, "name");
  else if (CLAUSE.has(w) || (head === "init" && (w === "python" || w === "offset"))) {
    r.push(i, j, "kw2");
    if (r.images && w !== "expression") r.images = false;
  }
}

/** Operators; anything else is skipped. */
function readOther(r: LineRead, c: string) {
  if (/[:=()[\]{},+\-*/<>!%.|&]/.test(c)) {
    r.push(r.i, r.i + 1, "op");
    // `show x at y:` — after the colon only an ATL block can follow
    if (c === "(" && r.images) r.images = false;
  }
  r.i++;
}

/** A string from the quote at `at`, its text tags, variables and escapes read the way the box view reads them
 *  (renpyText.ts); returns where it ends. */
function string(
  text: string,
  at: number,
  push: (from: number, to: number, tok: TokClass) => void,
): number {
  const q = text[at];
  const close = text.startsWith(q.repeat(3), at) ? q.repeat(3) : q;
  const inner = at + close.length;
  let end = inner;
  while (end < text.length && !text.startsWith(close, end))
    end += text[end] === "\\" && end + 1 < text.length ? 2 : 1;
  const stop = Math.min(text.length, end + close.length);
  push(at, inner, "str");
  for (const t of tokenize(text.slice(inner, end)))
    push(inner + t.from, inner + t.to, stringPart(t, text[inner + t.from]));
  push(end, stop, "str");
  return stop;
}

/** How a piece of a string is coloured: tags, variables, and escapes written with a backslash (`{{`/`[[` stay text). */
function stringPart(t: Tok, first: string): TokClass {
  if (t.kind === "tag") return "tag";
  if (t.kind === "var") return "var";
  return t.kind === "escape" && first === "\\" ? "esc" : "str";
}
