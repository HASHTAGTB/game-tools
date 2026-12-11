import { useState } from "react";
import { pickOf, type Chunk, type FileDiff, type Pick } from "@/shared/lib/diff/files";
import type { Outcome } from "./store";

/** The sides picked in the Changes view, in three layers, so "the whole file" and "everything" need no file's
 *  changes worked out (only files near the screen are): a change's own pick, else its file's side, else everything's
 *  side, else its default (side b in a review; in a merge the side that changed it
 *  alone, none for a clash). */

type Side = "a" | "b";
type Layers = { all?: Side; files: Map<string, Side>; chunks: Map<string, Map<string, Pick>> };

const fresh = (): Layers => ({ files: new Map(), chunks: new Map() });

export function usePicks(merge: boolean) {
  const [l, setL] = useState<Layers>(fresh);

  /** The picks of one file's changes, for pickOf (changes left out keep their default). */
  const effective = (d: FileDiff) => {
    const own = l.chunks.get(d.path);
    const side = l.files.get(d.path) ?? l.all;
    const out = new Map<string, Pick>();
    for (const c of d.chunks) {
      const p = own?.get(c.id) ?? side;
      if (p) out.set(c.id, p);
    }
    return out;
  };
  const resolved = (d: FileDiff) => {
    const p = effective(d);
    return d.chunks.map((c: Chunk) => pickOf(p, c));
  };

  const setPick = (path: string, chunk: string, pick: Pick) =>
    setL((x) => ({
      ...x,
      chunks: new Map(x.chunks).set(path, new Map(x.chunks.get(path)).set(chunk, pick)),
    }));
  const pickFile = (path: string, side: Side) =>
    setL((x) => {
      const chunks = new Map(x.chunks);
      chunks.delete(path);
      return { ...x, files: new Map(x.files).set(path, side), chunks };
    });
  const pickAll = (side: Side) => setL({ ...fresh(), all: side });
  const reset = () => setL(fresh());

  /** A review: whether Accept changes this file (some change of it goes back to side a). Without picks of its own
   *  changes the layers say; with them (so it was drawn, its changes known) `diff` gives them. */
  const touched = (path: string, diff: () => FileDiff) => {
    if (!l.chunks.get(path)?.size) return (l.files.get(path) ?? l.all) === "a";
    return resolved(diff()).some((p) => p !== "b");
  };
  /** Picks made by hand that change something (any layer): what closing would drop. A pick of what its layer below
   *  already says (or, in a review, of side b with nothing below) doesn't count. */
  const made = () => {
    const none = merge ? undefined : "b";
    const all = l.all !== undefined && l.all !== none ? 1 : 0;
    const files = [...l.files.values()].filter((s) => s !== (l.all ?? none)).length;
    const chunks = [...l.chunks].reduce((n, [path, m]) => {
      const below = l.files.get(path) ?? l.all ?? none;
      return n + [...m.values()].filter((p) => p !== below).length;
    }, 0);
    return all + files + chunks;
  };

  /** The side every change uses (of one file whose changes are known, or of all), if they all use one. In a review
   *  "everything" goes by the layers alone; a merge has few files, all worked out (`diffs`). */
  const wholeOf = (d: FileDiff) => sameSide(resolved(d));
  const everything = (diffs: FileDiff[]): Side | undefined => {
    if (merge) return sameSide(diffs.flatMap(resolved));
    const base = l.all ?? "b";
    const all = [...l.files.values(), ...[...l.chunks.values()].flatMap((m) => [...m.values()])];
    return all.every((p) => p === base) ? base : undefined;
  };
  /** A merge's clashes nobody picked yet. */
  const open = (diffs: FileDiff[]) =>
    diffs.reduce((n, d) => n + resolved(d).filter((p) => p === undefined).length, 0);

  return {
    effective,
    setPick,
    pickFile,
    pickAll,
    reset,
    touched,
    made,
    wholeOf,
    everything,
    open,
  };
}

export type SessionPicks = ReturnType<typeof usePicks>;

function sameSide(ps: (Pick | undefined)[]): Side | undefined {
  if (ps.length && ps.every((p) => p === "a")) return "a";
  return ps.length && ps.every((p) => p === "b") ? "b" : undefined;
}

/** What a file comes to with its picks. */
export function outcomeOf(d: FileDiff, b: string | null, picks: Map<string, Pick>): Outcome {
  const text = d.build(picks);
  const resolved = d.chunks.map((c) => pickOf(picks, c) ?? "a");
  const whole =
    !resolved.length || resolved.every((r) => r === "b")
      ? "b"
      : resolved.every((r) => r === "a")
        ? "a"
        : "mixed";
  return { path: d.path, text, changed: text !== b, binary: d.kind === "binary", whole };
}
