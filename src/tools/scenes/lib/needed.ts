import { useEffect } from "react";
import { create } from "zustand";
import { writeIfUnchanged } from "@/shared/lib/fileSync";
import { useGame } from "@/shared/lib/game";
import type { Manifest } from "@/shared/lib/manifest";
import { whileVisible } from "@/shared/lib/toolState";
import { errorMessage } from "@/shared/lib/utils";
import { jsonText, locationVersion, readFile, statFile, TOOLS_DIR } from "@/shared/lib/workspace";
import { useScenes } from "../state";
import { joinLook, looksOf, poseLabel } from "./sprites";

/** Art and music given a name in the cards before the game has a file for it (`.game-tools/needed.json`). Only names
 *  added on purpose (the "+" and "Use …" of the background, music and show cards) go in, so a card keeps offering
 *  every one of them, not only the one its line uses. A name leaves the file once the game has its file; until then it
 *  is listed in the Checks with a button to drop it. Shared by everyone, like the other `.game-tools` files. */

/** character tag → outfit → pose ("" for the plain one) → expressions: how sprites are drawn, each level for the one
 *  above it. An empty level is a name that waits for what comes under it (a new pose without faces yet). */
type NeededSprites = Record<string, Record<string, Record<string, string[]>>>;
export type Needed = { backgrounds: string[]; music: string[]; sprites: NeededSprites };

const PATH = `${TOOLS_DIR}/needed.json`;
const NONE: Needed = { backgrounds: [], music: [], sprites: {} };

const strings = (v: unknown) =>
  Array.isArray(v) ? v.filter((s): s is string => typeof s === "string" && !!s) : [];
const record = (v: unknown): Record<string, unknown> =>
  v && typeof v === "object" && !Array.isArray(v) ? (v as Record<string, unknown>) : {};
const mapValues = <A, B>(o: Record<string, A>, f: (a: A) => B) =>
  Object.fromEntries(Object.entries(o).map(([k, v]) => [k, f(v)]));

function parse(text: string | null): Needed {
  try {
    const f = record(text ? JSON.parse(text) : null);
    return {
      backgrounds: strings(f.backgrounds),
      music: strings(f.music),
      sprites: mapValues(record(f.sprites), (outfits) =>
        mapValues(record(outfits), (poses) => mapValues(record(poses), strings)),
      ),
    };
  } catch {
    return NONE;
  }
}

const sorted = (xs: string[]) => [...new Set(xs)].sort((a, b) => a.localeCompare(b));
const byKey = <V>(o: Record<string, V>, f: (v: V) => unknown) =>
  Object.fromEntries(
    Object.entries(o)
      .sort(([a], [b]) => a.localeCompare(b))
      .map(([k, v]) => [k, f(v)]),
  );

/** Names sorted at every level, so the file comes out the same whoever writes it. */
const fileText = (n: Needed) =>
  jsonText({
    version: 1,
    backgrounds: sorted(n.backgrounds),
    music: sorted(n.music),
    sprites: byKey(n.sprites, (outfits) => byKey(outfits, (poses) => byKey(poses, sorted))),
  });

type Store = {
  needed: Needed;
  /** the location the file was read from (`locationVersion`), -1 before the first read */
  readFor: number;
  /** counts the reads of the file (the first and the ones after a change made elsewhere) */
  reads: number;
  /** the file's change time as last read or written (null: no file) */
  mtime: number | null;
};

const useNeeded = create<Store>(() => ({ needed: NONE, readFor: -1, reads: 0, mtime: null }));
/** `.game-tools/needed.json` as last read or written. */
export const useNeededNames = () => useNeeded((s) => s.needed);

async function readNeeded(at: number) {
  const f = await readFile(PATH).catch(() => null);
  useNeeded.setState((s) => ({
    needed: parse(f?.text ?? null),
    mtime: f?.mtime ?? null,
    readFor: at,
    reads: s.reads + 1,
  }));
}

let reading: { at: number; done: Promise<void> } | null = null;
/** Reads the file if it wasn't read for this location yet. */
function ensureNeeded() {
  const at = locationVersion();
  if (reading?.at !== at) reading = { at, done: readNeeded(at) };
  return reading.done;
}

let queue = Promise.resolve();
/** Runs `fn` after the changes before it (one at a time); a failed one doesn't stop the ones after it. */
function queued(fn: () => Promise<void>) {
  const run = queue.then(fn);
  queue = run.catch(() => {});
  return run;
}

/** Reads the file again if it changed somewhere else (a git pull, another tab, GitHub sync, a hand edit). */
const checkNeeded = () =>
  queued(async () => {
    const at = locationVersion();
    if (useNeeded.getState().readFor !== at) return;
    // offline, permission gone: tried again at the next check
    const mtime = await statFile(PATH).then(
      (t) => ({ t }),
      () => null,
    );
    if (mtime && mtime.t !== useNeeded.getState().mtime) await readNeeded(at);
  });

const tell = (msg: string) => useScenes.getState().setError(msg);

/** Applies `edit` and writes the file (one change at a time, after it was read). If someone else wrote it meanwhile,
 *  their file is taken and `edit` applied to it instead. Nothing is written when `edit` changes nothing. A write that
 *  fails puts the names back as the file has them and says so. */
function changeNeeded(edit: (n: Needed) => Needed) {
  return queued(async () => {
    await ensureNeeded();
    let base = useNeeded.getState().needed;
    try {
      for (let tries = 0; tries < 3; tries++) {
        const after = edit(base);
        const text = fileText(after);
        if (text === fileText(base)) return;
        useNeeded.setState({ needed: after });
        const r = await writeIfUnchanged(PATH, text, useNeeded.getState().mtime);
        if ("mtime" in r) {
          useNeeded.setState({ mtime: r.mtime });
          return;
        }
        base = parse(r.theirs?.text ?? null);
        useNeeded.setState({ needed: base, mtime: r.theirs?.mtime ?? null });
      }
      tell("Could not save the change to needed.json: it kept changing somewhere else. Try again.");
    } catch (e) {
      useNeeded.setState({ needed: base });
      tell(`Could not save needed.json: ${errorMessage(e)}`);
    }
  });
}

// ---------------------------------------------------------------- edits

// A name typed in a card goes in unless the game has its file.

export function noteBackground(m: Manifest | null, name: string) {
  if (name !== "black" && !m?.backgrounds.includes(name))
    void changeNeeded((n) => ({ ...n, backgrounds: [...n.backgrounds, name] }));
}
export function noteMusic(m: Manifest | null, name: string) {
  if (!hasTrack(m, name)) void changeNeeded((n) => ({ ...n, music: [...n.music, name] }));
}
export function noteSprite(m: Manifest | null, ...path: SpritePath) {
  if (!hasSprite(m, path)) addSprite(...path);
}

/** A sprite name: the tag, an outfit of it, a pose in that outfit, a face in that pose (as far as `path` goes). */
type SpritePath = [tag: string, outfit?: string, pose?: string, expr?: string];

/** Adds the sprite name at `path`, with the levels above it. */
const addSprite = (...[tag, outfit, pose, expr]: SpritePath) =>
  void changeNeeded((n) => {
    const outfits = { ...n.sprites[tag] };
    if (outfit !== undefined) {
      const poses = { ...outfits[outfit] };
      if (pose !== undefined) poses[pose] = [...(poses[pose] ?? []), ...(expr ? [expr] : [])];
      outfits[outfit] = poses;
    }
    return { ...n, sprites: { ...n.sprites, [tag]: outfits } };
  });

type NeededName =
  | { kind: "background" | "music"; name: string }
  | { kind: "sprite"; path: SpritePath };

/** Takes the name out of the file, with everything under it (a sprite path: the outfit takes its poses along). */
export const dropNeeded = (x: NeededName) =>
  changeNeeded((n) => {
    if (x.kind !== "sprite") {
      const list = x.kind === "music" ? "music" : "backgrounds";
      return { ...n, [list]: n[list].filter((b) => b !== x.name) };
    }
    const [tag, outfit, pose, expr] = x.path;
    const sprites = structuredClone(n.sprites);
    if (outfit === undefined) delete sprites[tag];
    else if (pose === undefined) delete sprites[tag]?.[outfit];
    else if (expr === undefined) delete sprites[tag]?.[outfit]?.[pose];
    else {
      const poses = sprites[tag]?.[outfit];
      if (poses?.[pose]) poses[pose] = poses[pose].filter((e) => e !== expr);
    }
    return { ...n, sprites };
  });

// ---------------------------------------------------------------- what the cards and the checks read

/** The outfits, poses and faces the file has for a character, as looks of the outfit (no file). */
export function neededLooks(n: Needed, tag: string, outfit: string) {
  return Object.entries(n.sprites[tag]?.[outfit] ?? {}).flatMap(([pose, exprs]) =>
    exprs.map((expr) => ({ look: joinLook(expr, pose), expr, pose, file: null })),
  );
}
export const neededPoses = (n: Needed, tag: string, outfit: string) =>
  Object.keys(n.sprites[tag]?.[outfit] ?? {});
export const neededOutfits = (n: Needed, tag: string) => Object.keys(n.sprites[tag] ?? {});

/** `key`: the name in full, one per row (labels of two names can read alike) */
type NeededRow = { key: string; label: string; name: NeededName };

/** Each name the file has that the game has no file for: what the checks show. Sprite levels the game already has
 *  (the outfit of a new pose) are only the way to it, not rows of their own. */
export function neededRows(n: Needed, m: Manifest | null): NeededRow[] {
  const plain = (kind: "background" | "music", names: string[], has: (x: string) => boolean) =>
    sorted(names)
      .filter((x) => !has(x))
      .map((x): NeededRow => ({ key: `${kind} ${x}`, label: x, name: { kind, name: x } }));
  return [
    ...plain("background", n.backgrounds, (b) => !!m?.backgrounds.includes(b)),
    ...plain("music", n.music, (t) => hasTrack(m, t)),
    ...spritePaths(n.sprites)
      .filter((path) => !hasSprite(m, path))
      .map((path): NeededRow => ({
        key: `sprite ${JSON.stringify(path)}`,
        label: spriteLabel(path),
        name: { kind: "sprite", path },
      })),
  ];
}

/** Every sprite name in the file, each level on its own, a level before the ones under it. */
const spritePaths = (s: NeededSprites): SpritePath[] =>
  Object.entries(s).flatMap(([tag, outfits]) => [
    [tag] as SpritePath,
    ...Object.entries(outfits).flatMap(([outfit, poses]) => [
      [tag, outfit] as SpritePath,
      ...Object.entries(poses).flatMap(([pose, exprs]) => [
        [tag, outfit, pose] as SpritePath,
        ...exprs.map((e): SpritePath => [tag, outfit, pose, e]),
      ]),
    ]),
  ]);

/** "rin swimsuit · arms crossed · shy", "rin swimsuit · no pose · shy" (the plain pose said, so a face in it doesn't
 *  read like a pose of the same name) */
const spriteLabel = ([tag, outfit, pose, expr]: SpritePath) =>
  [[tag, outfit].filter(Boolean).join(" "), ...(pose === undefined ? [] : [poseLabel(pose)])]
    .concat(expr === undefined ? [] : [expr])
    .join(" · ");

const hasTrack = (m: Manifest | null, t: string) =>
  !!m && (m.music.includes(t) || m.musicUnused.includes(t));

/** Whether the game has the sprite name at `path` (the plain pose is no name of its own: always had). */
function hasSprite(m: Manifest | null, [tag, outfit, pose, expr]: SpritePath) {
  if (outfit === undefined) return !!m?.sprites[tag];
  if (pose === undefined) return !!m?.sprites[tag]?.[outfit];
  const looks = looksOf(m, tag, outfit).filter((l) => l.pose === pose);
  if (expr === undefined) return !pose || looks.length > 0;
  return looks.some((l) => l.expr === expr && !!l.file);
}

/** The entries `keep` gives a value for (null: left out). */
const keptOf = <A, B>(o: Record<string, A>, keep: (k: string, v: A) => B | null) =>
  Object.fromEntries(
    Object.entries(o).flatMap(([k, v]) => {
      const b = keep(k, v);
      return b === null ? [] : [[k, b] as const];
    }),
  );

/** The file without the names the game now has files for (and the levels that were only the way to them). */
function withoutArrived(n: Needed, m: Manifest): Needed {
  // a level stays while it still holds something, or the game doesn't have it
  const stays = <V>(path: SpritePath, under: V, size: number) =>
    size || !hasSprite(m, path) ? under : null;
  const sprites = keptOf(n.sprites, (tag, outfits) => {
    const o = keptOf(outfits, (outfit, poses) => {
      const p = keptOf(poses, (pose, exprs) => {
        const left = exprs.filter((e) => !hasSprite(m, [tag, outfit, pose, e]));
        return stays([tag, outfit, pose], left, left.length);
      });
      return stays([tag, outfit], p, Object.keys(p).length);
    });
    return stays([tag], o, Object.keys(o).length);
  });
  return {
    backgrounds: n.backgrounds.filter((b) => !m.backgrounds.includes(b)),
    music: n.music.filter((t) => !hasTrack(m, t)),
    sprites,
  };
}

/** Reads the file (and again whenever it changes elsewhere), and takes out what the game has files for whenever the
 *  file is read or the game's files change (only with the game's media there: without it every name would look
 *  missing, and none could arrive). Not after each change made here: those only add names the game doesn't have. */
export function useNeededUpkeep() {
  const m = useGame((g) => g.manifest);
  const reads = useNeeded((s) => s.reads);
  useEffect(() => {
    void ensureNeeded();
  });
  useEffect(() => whileVisible(() => void checkNeeded()), []);
  useEffect(() => {
    if (reads === 0 || !m?.media) return;
    void changeNeeded((n) => withoutArrived(n, m));
  }, [m, reads]);
}
