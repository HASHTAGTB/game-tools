import type { Chunk, FileDiff } from "@/shared/lib/diff/files";
import { diffSeq, likeness, wordDiff, type Piece } from "@/shared/lib/diff/seq";

/** A file of the Changes view as rows of the split view, GitHub style: each row is one line of side a beside one line
 *  of side b, so both sides stay level however long a line wraps. Unchanged stretches fold to a few lines of context. */

/** One side of a row: its line number (none for the tools' JSON read by meaning), its text in pieces (the changed
 *  words marked), and whether the line itself changed. Null: that side has no line here. */
export type Cell = { n?: number; pieces: Piece[]; changed: boolean } | null;
export type LineRow = { a: Cell; b: Cell };

export type Block =
  | { kind: "same"; id: string; rows: LineRow[] }
  /** unchanged lines folded away; `rows` are what opening shows */
  | { kind: "fold"; id: string; rows: LineRow[] }
  | { kind: "change"; chunk: Chunk; rows: LineRow[] };

/** Unchanged lines shown around a change. */
const CONTEXT = 3;

const plain = (text: string, n?: number): Cell => ({
  n,
  pieces: [{ text, changed: false }],
  changed: false,
});

const changed = (text: string, n?: number): Cell => ({
  n,
  pieces: [{ text, changed: true }],
  changed: true,
});

/** Line numbers counting up from `start` (none without one). */
const counter = (start: number | undefined) => {
  let n = start;
  return () => (n === undefined ? undefined : n++);
};

/** Edited lines side by side: each with its counterpart, the changed words marked when they're alike, the whole line
 *  when not; what's left over faces an empty cell. */
function pairEdited(
  la: string[],
  lb: string[],
  na: () => number | undefined,
  nb: () => number | undefined,
) {
  return Array.from({ length: Math.max(la.length, lb.length) }, (_, i): LineRow => {
    const x = la[i],
      y = lb[i];
    if (x === undefined || y === undefined || likeness(x, y) <= 0.35)
      return {
        a: x === undefined ? null : changed(x, na()),
        b: y === undefined ? null : changed(y, nb()),
      };
    const w = wordDiff(x, y);
    return {
      a: { n: na(), pieces: w.a, changed: true },
      b: { n: nb(), pieces: w.b, changed: true },
    };
  });
}

/** A change's lines paired up: lines both sides kept stay level, edited ones pair with their counterpart. */
function pairLines(a: string[], b: string[], startA?: number, startB?: number): LineRow[] {
  const na = counter(startA),
    nb = counter(startB);
  return diffSeq(a, b).flatMap((r) => {
    const la = a.slice(r.a0, r.a1);
    if (r.same) return la.map((l) => ({ a: plain(l, na()), b: plain(l, nb()) }));
    return pairEdited(la, b.slice(r.b0, r.b1), na, nb);
  });
}

/** The file's blocks, top to bottom, and how many lines each side lost / gained. */
export function blocksOf(file: FileDiff): { blocks: Block[]; removed: number; added: number } {
  const numbered = file.kind === "text";
  let na = 1,
    nb = 1;
  const blocks: Block[] = [];
  file.parts.forEach((p, i) => {
    if ("same" in p) {
      const rows = p.same.map((l, j) => ({
        a: plain(l, numbered ? na + j : undefined),
        b: plain(l, numbered ? nb + j : undefined),
      }));
      na += p.same.length;
      nb += p.same.length;
      const head = i === 0 ? 0 : CONTEXT,
        tail = i === file.parts.length - 1 ? 0 : CONTEXT;
      if (rows.length - head - tail <= 1) {
        blocks.push({ kind: "same", id: `s${i}`, rows });
        return;
      }
      if (head) blocks.push({ kind: "same", id: `s${i}h`, rows: rows.slice(0, head) });
      blocks.push({ kind: "fold", id: `f${i}`, rows: rows.slice(head, rows.length - tail) });
      if (tail) blocks.push({ kind: "same", id: `s${i}t`, rows: rows.slice(rows.length - tail) });
      return;
    }
    const c = p.chunk;
    const whole = c.kind === "file";
    const rows = pairLines(
      c.a,
      c.b,
      numbered || whole ? na : undefined,
      numbered || whole ? nb : undefined,
    );
    na += c.a.length;
    nb += c.b.length;
    blocks.push({ kind: "change", chunk: c, rows });
  });
  let removed = 0,
    added = 0;
  for (const b of blocks)
    if (b.kind === "change")
      for (const r of b.rows) {
        if (r.a?.changed) removed++;
        if (r.b?.changed) added++;
      }
  return { blocks, removed, added };
}
