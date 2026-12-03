/** The text between a line's quotes, as Ren'Py reads it: plain text, text tags (`{w=0.5}`, `{i}…{/i}`), variables
 *  (`[name]`) and escapes (`\"`, `\n`, `{{`, `[[`). The one codec for it: the parser, the box view's text, the
 *  checks, the colouring and the preview all read it through `tokenize`, and plain text goes in through `escapeText`.
 *  Offsets are into the raw text between the quotes. */

export type Tok =
  | { kind: "text"; from: number; to: number; text: string }
  /** `\"`, `\n`, `{{`, `[[`: what it stands for in `text` */
  | { kind: "escape"; from: number; to: number; text: string }
  /** `[name]`: a variable Ren'Py fills in; `text` is it as written */
  | { kind: "var"; from: number; to: number; text: string }
  | { kind: "tag"; from: number; to: number; name: string; value: string | null; close: boolean };

/** The escape, variable or tag that starts at `i`, if one does. */
function special(raw: string, i: number): Tok | null {
  const c = raw[i];
  if (c === "\\" && i + 1 < raw.length) {
    const n = raw[i + 1];
    return { kind: "escape", from: i, to: i + 2, text: n === "n" ? "\n" : n };
  }
  if ((c === "{" || c === "[") && raw[i + 1] === c)
    return { kind: "escape", from: i, to: i + 2, text: c };
  if (c === "[") {
    const end = raw.indexOf("]", i);
    return end > i ? { kind: "var", from: i, to: end + 1, text: raw.slice(i, end + 1) } : null;
  }
  if (c === "{") {
    const end = raw.indexOf("}", i);
    return end > i ? tagAt(raw, i, end) : null;
  }
  return null;
}

/** The tag from `{` at `i` to `}` at `end`. */
function tagAt(raw: string, i: number, end: number): Tok {
  const body = raw.slice(i + 1, end);
  const close = body.startsWith("/");
  const [name, ...v] = (close ? body.slice(1) : body).split("=");
  return {
    kind: "tag",
    from: i,
    to: end + 1,
    name: name.trim(),
    value: v.length ? v.join("=") : null,
    close,
  };
}

export function tokenize(raw: string): Tok[] {
  const out: Tok[] = [];
  let run = "",
    runFrom = 0;
  const flush = (at: number) => {
    if (run) out.push({ kind: "text", from: runFrom, to: at, text: run });
    run = "";
  };
  for (let i = 0; i < raw.length;) {
    const tok = special(raw, i);
    if (tok) {
      flush(i);
      out.push(tok);
      i = tok.to;
      continue;
    }
    if (!run) runFrom = i;
    run += raw[i];
    i++;
  }
  flush(raw.length);
  return out;
}

/** Plain text as it goes between quotes: `\` and `"` escaped, `{` and `[` doubled (else Ren'Py reads them as a
 *  text tag or a variable), line breaks as `\n`. */
export const escapeText = (s: string) =>
  s
    .replaceAll("\\", "\\\\")
    .replaceAll('"', '\\"')
    .replaceAll("{", "{{")
    .replaceAll("[", "[[")
    .replaceAll("\n", "\\n");

/** The other way: what the text between the quotes says (tags and variables kept as they're written). */
export const unescapeText = (raw: string) =>
  tokenize(raw)
    .map((t) => (t.kind === "tag" ? raw.slice(t.from, t.to) : t.text))
    .join("");

/** Tags that come in pairs, `{i}…{/i}`. */
export const PAIRED = new Set([
  "i",
  "b",
  "u",
  "s",
  "cps",
  "color",
  "size",
  "alpha",
  "font",
  "k",
  "a",
  "plain",
]);

// ---------------------------------------------------------------- the text crawl

type Style = { i: boolean; b: boolean; u: boolean; s: boolean };
/** What the preview writes out, in order: characters (with their style and speed) and pauses (seconds; `click`: the
 *  player has to click, shown as a short pause). */
export type Beat =
  | { kind: "char"; ch: string; style: Style; cps: number }
  | { kind: "pause"; seconds: number; click: boolean };

/** Characters per second at Ren'Py's default text speed setting. */
const BASE_CPS = 40;

/** How much faster a `{cps=…}` writes: `*0.5` → 0.5, `20` (characters per second) → 20 / 40. */
export function factorOf(value: string | null, base = BASE_CPS) {
  const v = value ?? "";
  const f = v.startsWith("*") ? +v.slice(1) : +v / base;
  return f > 0 ? f : 1;
}

/** A pause tag's length when it has no number of seconds that reads (`{w}`/`{p}` alone wait for a click: 0.6). */
const PAUSES: Record<string, number> = { w: 0.5, p: 0.6 };

function pauseOf(name: string, value: string | null): Beat | null {
  if (!Object.hasOwn(PAUSES, name)) return null;
  return { kind: "pause", seconds: value ? +value || PAUSES[name] : 0.6, click: !value };
}

type TagTok = Extract<Tok, { kind: "tag" }>;

/** The text crawl's state: the style and the speeds the tags so far set. */
class Crawl {
  out: Beat[] = [];
  style: Style = { i: false, b: false, u: false, s: false };
  speeds: number[] = [];
  constructor(readonly base: number) {}
  char(ch: string) {
    const cps = this.speeds.reduce((a, f) => a * f, this.base);
    this.out.push({ kind: "char", ch, style: { ...this.style }, cps });
  }
  tag({ name, value, close }: TagTok) {
    if (name in this.style) this.style[name as keyof Style] = !close;
    else if (name === "cps") this.speed(value, close);
    else {
      const pause = pauseOf(name, value);
      if (pause) this.out.push(pause);
      // `{p}` goes on in a new line
      if (pause && name === "p") this.char("\n");
    }
  }
  speed(value: string | null, close: boolean) {
    if (close) this.speeds.pop();
    else if (value) this.speeds.push(factorOf(value, this.base));
  }
}

/** `base`: the game's text speed (`preferences.text_cps`, GameLayout.cps). */
export function beatsOf(raw: string, base = BASE_CPS): Beat[] {
  const crawl = new Crawl(base);
  for (const t of tokenize(raw)) {
    if (t.kind === "tag") crawl.tag(t);
    else for (const ch of t.text) crawl.char(ch);
  }
  return crawl.out;
}
