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

export function tokenize(raw: string): Tok[] {
  const out: Tok[] = [];
  let run = "",
    runFrom = 0;
  const flush = (at: number) => {
    if (run) out.push({ kind: "text", from: runFrom, to: at, text: run });
    run = "";
  };
  for (let i = 0; i < raw.length;) {
    const c = raw[i];
    if (c === "\\" && i + 1 < raw.length) {
      flush(i);
      const n = raw[i + 1];
      out.push({ kind: "escape", from: i, to: i + 2, text: n === "n" ? "\n" : n });
      i += 2;
      runFrom = i;
      continue;
    }
    if ((c === "{" || c === "[") && raw[i + 1] === c) {
      flush(i);
      out.push({ kind: "escape", from: i, to: i + 2, text: c });
      i += 2;
      runFrom = i;
      continue;
    }
    if (c === "[") {
      const end = raw.indexOf("]", i);
      if (end > i) {
        flush(i);
        out.push({ kind: "var", from: i, to: end + 1, text: raw.slice(i, end + 1) });
        i = end + 1;
        runFrom = i;
        continue;
      }
    }
    if (c === "{") {
      const end = raw.indexOf("}", i);
      if (end > i) {
        flush(i);
        const body = raw.slice(i + 1, end);
        const close = body.startsWith("/");
        const [name, ...v] = (close ? body.slice(1) : body).split("=");
        out.push({
          kind: "tag",
          from: i,
          to: end + 1,
          name: name.trim(),
          value: v.length ? v.join("=") : null,
          close,
        });
        i = end + 1;
        runFrom = i;
        continue;
      }
    }
    if (!run) runFrom = i;
    run += c;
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

export type Style = { i: boolean; b: boolean; u: boolean; s: boolean };
/** What the preview writes out, in order: characters (with their style and speed) and pauses (seconds; `click`: the
 *  player has to click, shown as a short pause). */
export type Beat =
  | { kind: "char"; ch: string; style: Style; cps: number }
  | { kind: "pause"; seconds: number; click: boolean };

/** Characters per second at Ren'Py's default text speed setting. */
export const BASE_CPS = 40;

/** How much faster a `{cps=…}` writes: `*0.5` → 0.5, `20` (characters per second) → 20 / 40. */
export function factorOf(value: string | null, base = BASE_CPS) {
  const v = value ?? "";
  const f = v.startsWith("*") ? +v.slice(1) : +v / base;
  return f > 0 ? f : 1;
}

/** `base`: the game's text speed (`preferences.text_cps`, GameLayout.cps). */
export function beatsOf(raw: string, base = BASE_CPS): Beat[] {
  const out: Beat[] = [];
  const style: Style = { i: false, b: false, u: false, s: false };
  const speeds: number[] = [];
  const cps = () => speeds.reduce((a, f) => a * f, base);
  for (const t of tokenize(raw)) {
    if (t.kind !== "tag") {
      for (const ch of t.text) out.push({ kind: "char", ch, style: { ...style }, cps: cps() });
      continue;
    }
    const { name, value, close } = t;
    if (name in style) {
      style[name as keyof Style] = !close;
      continue;
    }
    if (name === "cps") {
      if (close) speeds.pop();
      else if (value) speeds.push(factorOf(value, base));
      continue;
    }
    if (name === "w")
      out.push({ kind: "pause", seconds: value ? +value || 0.5 : 0.6, click: !value });
    else if (name === "p") {
      out.push(
        { kind: "pause", seconds: value ? +value || 0.6 : 0.6, click: !value },
        { kind: "char", ch: "\n", style: { ...style }, cps: cps() },
      );
    }
  }
  return out;
}
