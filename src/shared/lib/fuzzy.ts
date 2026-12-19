/** Matching for the finder (Ctrl+K), the same in every tool.
 *
 *  - Names (files, events, characters): `fuzzyMatch`. Each word of the query must appear as a subsequence, the words
 *    in any order ("ch2 intro" and "intro ch2" → "Chapter 2/Scenes/Intro"). Matches at word starts, in a row, and in
 *    the name part score higher; shorter texts win ties.
 *  - Text (note bodies, dialogue): `lineMatches`. Every word must appear as typed, and every line they're on is a
 *    hit; fuzzy matching over long text finds a "match" almost everywhere.
 *
 *  Both ignore case and accents ("auflosung" finds "Auflösung"), also accents written as a separate mark (decomposed
 *  text, e.g. pasted from macOS file names): text is taken in composed form (`nfc`) first. Folding then keeps one
 *  character per character, so the positions it gives (`marks`) point into `nfc(text)`, which looks the same as the
 *  text (and is the same string unless the text was decomposed). */

type Match = { score: number; marks: number[] };

/** `s` composed ("o" + U+0308 → "ö"): the text the finder matches and shows. Cheap when it's composed already. */
export const nfc = (s: string) => s.normalize("NFC");

/** Lower case without accents, one UTF-16 unit per unit of `nfc(s)` (so indexes line up with it). */
export function fold(s: string) {
  let out = "";
  for (const ch of nfc(s)) {
    const f = ch.normalize("NFD")[0].toLowerCase();
    // a unit for every unit of the original: characters outside the BMP keep their length
    out += f.length === ch.length ? f : ch;
  }
  return out;
}

const words = (q: string) => fold(q).split(/\s+/).filter(Boolean);

const SEP = /[/\s_\-.()]/;
const isStart = (s: string, i: number) => {
  if (i === 0) return true;
  const p = s[i - 1],
    c = s[i];
  return SEP.test(p) || (/[a-z]/.test(p) && /[A-Z]/.test(c)) || (/\D/.test(p) && /\d/.test(c));
};

/** `tok` in `s` with its first character at `start`, each next one as soon as it comes; null if the rest doesn't fit,
 *  or if it's scattered: a jump into the middle of a word is allowed once per three letters ("char" doesn't find
 *  "Reference/Behaviour", but "chr" finds "Chapter Rin" and "chpt" finds "Chapter"). */
function matchAt(s: string, low: string, tok: string, start: number): Match | null {
  const marks = [start];
  let score = isStart(s, start) ? 8 : 0,
    j = start,
    loose = Math.floor(tok.length / 3);
  for (let k = 1; k < tok.length; k++) {
    const n = low.indexOf(tok[k], j + 1);
    if (n === -1) return null;
    if (n !== j + 1 && !isStart(s, n) && --loose < 0) return null;
    score += n === j + 1 ? 5 : (isStart(s, n) ? 6 : 0) - Math.min(n - j - 1, 4);
    marks.push(n);
    j = n;
  }
  return { score, marks };
}

/** The best-scoring place for `tok` in `s` (folded as `low`), starting at `from` or later. */
function matchToken(s: string, low: string, tok: string, from: number): Match | null {
  let best: Match | null = null;
  for (
    let start = low.indexOf(tok[0], from);
    start !== -1;
    start = low.indexOf(tok[0], start + 1)
  ) {
    const m = matchAt(s, low, tok, start);
    // a later start can still fit (fewer jumps into the middle of words)
    if (!m) continue;
    if (!best || m.score > best.score) best = m;
  }
  return best;
}

/** `query` fuzzy-matched against `s`, or null. `nameAt`: where the name starts (a path's last part), which counts
 *  more than what's before it. */
export function fuzzyMatch(raw: string, query: string, nameAt = 0): Match | null {
  const toks = words(query);
  if (!toks.length) return null;
  const s = nfc(raw);
  if (s !== raw) nameAt = nfc(raw.slice(0, nameAt)).length;
  const low = fold(s);
  let score = 0;
  const marks: number[] = [];
  for (const tok of toks) {
    const inName = matchToken(s, low, tok, nameAt);
    const m = inName ? { ...inName, score: inName.score + 10 } : matchToken(s, low, tok, 0);
    if (!m) return null;
    score += m.score;
    marks.push(...m.marks);
  }
  const name = low.slice(nameAt),
    q = toks.join(" ");
  if (name === q) score += 30;
  else if (name.startsWith(q)) score += 15;
  return {
    score: score - s.length * 0.05,
    marks: [...new Set(marks)].sort((a, b) => a - b),
  };
}

/** The best fuzzy match among several names for one thing (a name and its aliases): the first counts a bit more. */
export function fuzzyBest(names: string[], query: string): (Match & { which: number }) | null {
  let best: (Match & { which: number }) | null = null;
  names.forEach((n, which) => {
    const m = fuzzyMatch(n, query);
    if (m && (!best || m.score - which > best.score))
      best = { ...m, score: m.score - which, which };
  });
  return best;
}

/** Sorts scored hits best first and keeps `limit`. */
export const topHits = <T extends { score: number }>(hits: T[], limit: number) =>
  hits.sort((a, b) => b.score - a.score).slice(0, limit);

/** A bit of text around a found word, with the words lit. */
export type Snippet = { text: string; marks: number[] };

/** About 90 characters of `text` from a little before `i` (not before `lo` nor past `hi`), on one line, with every
 *  word of `toks` lit in it. */
function snippetAt(
  text: string,
  low: string,
  i: number,
  toks: string[],
  lo = 0,
  hi = text.length,
): Snippet {
  const from = Math.max(lo, i - 30),
    to = Math.min(hi, from + 90);
  const lead = from > lo ? "…" : "";
  const marks: number[] = [];
  for (const t of toks)
    for (let j = low.indexOf(t, from); j !== -1 && j + t.length <= to; j = low.indexOf(t, j + 1))
      for (let k = 0; k < t.length; k++) marks.push(j - from + lead.length + k);
  return squash(lead + text.slice(from, to) + (to < hi ? "…" : ""), marks);
}

/** Whitespace runs as one space (none at the start); the marks move along. */
function squash(raw: string, marks: number[]): Snippet {
  let out = "";
  const at: number[] = [];
  for (const ch of raw) {
    const skip = /\s/.test(ch) && (!out || out.endsWith(" "));
    for (let u = 0; u < ch.length; u++) at.push(skip ? -1 : out.length + u);
    if (!skip) out += /\s/.test(ch) ? " " : ch;
  }
  return {
    text: out,
    marks: [...new Set(marks.map((m) => at[m]).filter((m) => m >= 0))],
  };
}

/** A line a text search found: a snippet of it with the words lit, which line (from 0) and where in the text the
 *  first word on it is (`low` lines up with the text), for going there. */
export type LineHit = Snippet & { line: number; at: number };

/** A line some words are on: where it ends, which words, where the first one is. */
type Line = { end: number; has: Set<string>; first: number };

/** Each line a word of `toks` is on in `low`, by where it starts: only the places the words are get looked at. */
function linesWith(low: string, toks: string[]) {
  const lines = new Map<number, Line>();
  for (const t of toks)
    for (let j = low.indexOf(t); j !== -1; j = low.indexOf(t, j + 1)) {
      const start = low.lastIndexOf("\n", j - 1) + 1;
      const end = low.indexOf("\n", j);
      const l = lines.get(start) ?? {
        end: end === -1 ? low.length : end,
        has: new Set(),
        first: j,
      };
      lines.set(start, l);
      l.has.add(t);
      l.first = Math.min(l.first, j);
    }
  return lines;
}

/** Every line of `text` with the words of `query` on it, in order: the text must have every word; the lines listed
 *  are those with all of them, or, if no line has them all, every line with one. A snippet of each (trimmed, the
 *  words lit). */
export function lineMatches(raw: string, query: string, low = fold(raw)): LineHit[] {
  const toks = words(query);
  if (!toks.length || !toks.every((t) => low.includes(t))) return [];
  const lines = [...linesWith(low, toks)];
  const all = lines.filter(([, l]) => l.has.size === toks.length);
  const picked = (all.length ? all : lines).sort((a, b) => a[0] - b[0]);
  const text = nfc(raw);
  // line numbers counted on from the line before, not from the top each time
  let line = 0,
    counted = 0;
  return picked.map(([start, l]) => {
    line += newlines(low, counted, start);
    counted = start;
    let from = start;
    while (from < l.end && /\s/.test(text[from])) from++;
    return { ...snippetAt(text, low, l.first, toks, from, l.end), line, at: l.first };
  });
}

/** How many line breaks `s` has from `from` up to `to`. */
function newlines(s: string, from: number, to: number) {
  let n = 0;
  for (let k = s.indexOf("\n", from); k !== -1 && k < to; k = s.indexOf("\n", k + 1)) n++;
  return n;
}

/** Where the words of `query` are in `nfc(text)` (every place), for lighting them in a short text like a title. */
export function litWords(text: string, query: string, low = fold(text)): number[] {
  const marks: number[] = [];
  for (const t of words(query))
    for (let j = low.indexOf(t); j !== -1; j = low.indexOf(t, j + 1))
      for (let k = 0; k < t.length; k++) marks.push(j + k);
  return [...new Set(marks)].sort((a, b) => a - b);
}

/** Whether every word of `query` is somewhere in one of `texts` (folded). */
export const allWordsIn = (query: string, ...texts: string[]) =>
  words(query).every((w) => texts.some((t) => t.includes(w)));
