import { isUnder, joinPath } from "@/shared/lib/paths";
import { MINIGAMES_DIR } from "@/shared/lib/places";
import { freeName } from "@/shared/lib/utils";
import { jsonText, walkFiles } from "@/shared/lib/workspace";

/** The XP Platformer's levels: the files the game itself reads (spiel/27_level_dateien.rpy), with the game's names. */

export const XP_DIR = joinPath(MINIGAMES_DIR, "xp_platformer");
const LEVEL_DIR = joinPath(XP_DIR, "level");

/** The game draws in steps of 3 px, so things are placed in those too. */
export const RASTER = 3;
export const snap = (v: number) => Math.round(v / RASTER) * RASTER;

/** The width of the game's picture: the boss room is exactly one screen. */
export const SCREEN = 1920;

/** A window or icon. `art` is its class in the game ("Fenster": whatever a normal window is in that version), `bild` its
 *  picture. `hoch`: its top above the taskbar. */
export type Ding = {
  id: string;
  art: string;
  bild: number;
  x: number;
  hoch: number;
  /** The window its X opens. */
  folgt?: string;
  /** false: closed until another window's X opens it. */
  offen?: boolean;
  /** Kopieren: how far it travels. */
  weit?: number;
  /** BugIcon: hangs upside down. */
  haengt?: boolean;
  /** false: he can stand on it, but nobody sees it. */
  sichtbar?: boolean;
  /** Satoru's comments in main.py: next to its height, and over its landing code. */
  wert?: string;
  landen?: string;
};

/** A file to collect. `hinter`: the window in front of it. */
export type Blatt = { id: string; x: number; hoch: number; hinter?: string };

/** A level: what's in its file. Which version and which of its levels it is says only the file's place, so that's its id:
 *  "leben/2" is level/leben/2.json. Where the boss is isn't in it: that's the boss's own business (`Room`). */
export type Level = {
  id: string;
  ende: number;
  /** From x on, the world is this one. From 0 on: it's where the level begins, else that's the version's own. */
  welten: [number, string][];
  dinge: Ding[];
  loecher: [number, number][];
  dateien: Blatt[];
};

/** What's in the level folder: the levels, and for versions with several which boss is in each (as many as there are). */
export type Files = { levels: Level[]; bosses: Record<string, string[]> };
export const NO_FILES: Files = { levels: [], bosses: {} };

/** The boss's room. `weckt`: this far from the end of the level the boss wakes up. `fest`: Clippy is locked in during the
 *  fight; before that was in the game, it's only the last part of the level. */
export type Room = { weckt: number; fest: boolean };
/** From here on everything belongs to the boss: at least the last screen. */
export const roomStart = (l: Pick<Level, "ende">, room: Room) =>
  l.ende - Math.max(SCREEN, room.weckt);

export const versionOf = (id: string) => id.slice(0, id.lastIndexOf("/"));
export const numberOf = (id: string) => Number(id.slice(id.lastIndexOf("/") + 1));

export const isIcon = (d: Pick<Ding, "art">) => d.art === "Icon" || d.art === "BugIcon";
/** A window that does something of its own (Minen, Rechner, Kopieren). */
export const isProgram = (d: Pick<Ding, "art">) => !isIcon(d) && d.art !== "Fenster";
const WINDOW_NAMES: Record<number, string> = {
  1: "Bilder",
  2: "to do",
  3: "YouTube",
  4: "Media Player",
  5: "Paint",
  6: "Minesweeper",
  7: "main.py",
  8: "Internet",
  9: "Rechner",
  10: "Kopieren",
  11: "Solitär",
};
const ICON_NAMES: Record<number, string> = {
  1: "Spiele",
  2: "Arbeitsplatz",
  3: "Papierkorb",
  4: "to do.txt",
  5: "Netzwerk",
};

/** How far a new "Kopieren" window travels. */
const TRAVELS = 640;
/** Another picture or class for a window, with what goes with it. */
export function become(d: Omit<Ding, "id" | "x" | "hoch">, art: string, bild: number) {
  d.art = art;
  d.bild = bild;
  if (art === "Kopieren") d.weit ??= TRAVELS;
  else delete d.weit;
  return d;
}

export const nameOf = (d: Pick<Ding, "art" | "bild">) =>
  d.art === "BugIcon"
    ? "Bug 41"
    : ((isIcon(d) ? ICON_NAMES : WINDOW_NAMES)[d.bild] ?? `${d.art} ${d.bild}`);

/** The first free id with this letter: f1, f2 … windows, i icons, d files. */
export const freeId = (level: Pick<Level, "dinge" | "dateien">, letter: "f" | "i" | "d") => {
  const taken = new Set([...level.dinge, ...level.dateien].map((x) => x.id));
  return freeName(
    `${letter}1`,
    (id) => taken.has(id),
    (i) => `${letter}${i}`,
  );
};

/** Links to things that are gone, dropped (the game would stop at them). Changes `l`. */
function dropDeadLinks(l: Pick<Level, "dinge" | "dateien">) {
  const windows = new Set(l.dinge.filter((d) => !isIcon(d)).map((d) => d.id));
  for (const d of l.dinge) if (d.folgt && !windows.has(d.folgt)) delete d.folgt;
  for (const b of l.dateien) if (b.hinter && !windows.has(b.hinter)) delete b.hinter;
}

/** Takes these things out, and what pointed at them. Changes `l`. */
export function removeThings(l: Level, ids: ReadonlySet<string>) {
  relinked(l, () => {
    l.dinge = l.dinge.filter((d) => !ids.has(d.id));
    l.dateien = l.dateien.filter((b) => !ids.has(b.id));
    dropDeadLinks(l);
  });
}

/** Windows that an X opens. */
const opened = (dinge: Ding[]) => new Set(dinge.flatMap((d) => d.folgt ?? []));

/** After `change`, a window that no X opens any more is open from the start again: it would stay closed for good. */
export function relinked(l: Pick<Level, "dinge">, change: () => void) {
  const before = opened(l.dinge);
  change();
  const now = opened(l.dinge);
  for (const d of l.dinge) if (before.has(d.id) && !now.has(d.id)) delete d.offen;
}

// ---------------------------------------------------------------- the files

const levelPath = (id: string) => joinPath(LEVEL_DIR, `${id}.json`);
const BOSSES = joinPath(LEVEL_DIR, "bosse.json");
/** The level a file is, "leben/2"; null for any other file. */
const levelId = (path: string) =>
  isUnder(path, LEVEL_DIR)
    ? (/^([^/]+\/[1-9]\d*)\.json$/.exec(path.slice(LEVEL_DIR.length + 1))?.[1] ?? null)
    : null;
export const levelPaths = async () =>
  (await walkFiles(LEVEL_DIR)).filter((p) => p === BOSSES || levelId(p));
export const labelOf = (path: string) =>
  path === BOSSES ? "The list of bosses" : `Level "${levelId(path)}"`;

export const levelText = ({ ende, welten, dinge, loecher, dateien }: Level) =>
  jsonText({ ende, welten, dinge, loecher, dateien });
/** Everything as the text of its files. */
export const filesOf = ({ levels, bosses }: Files) =>
  new Map([
    ...levels.map((l) => [levelPath(l.id), levelText(l)] as const),
    ...(Object.keys(bosses).length ? [[BOSSES, jsonText(bosses)] as const] : []),
  ]);
/** The same for the game, which knows them from its own folder on. */
export const gameFiles = (files: Files) =>
  new Map([...filesOf(files)].map(([path, text]) => [path.slice(XP_DIR.length + 1), text]));

function normalizeLevel(raw: Partial<Level>, id: string): Level {
  const l: Level = {
    id,
    ende: typeof raw.ende === "number" ? raw.ende : 9600,
    welten: raw.welten ?? [],
    dinge: (raw.dinge ?? []).filter((d) => d?.id && d.art),
    loecher: raw.loecher ?? [],
    dateien: (raw.dateien ?? []).filter((d) => d?.id),
  };
  dropDeadLinks(l);
  return l;
}

/** The files with one file's text put in (null: deleted). Throws if it doesn't parse. */
export function applyFile(files: Files, path: string, text: string | null): Files | null {
  // without it the game doesn't run: if someone deletes it, the list stays as it was
  if (path === BOSSES) return text === null ? null : { ...files, bosses: JSON.parse(text) };
  const id = levelId(path);
  if (!id) return null;
  const rest = files.levels.filter((l) => l.id !== id);
  return {
    ...files,
    levels: text === null ? rest : [...rest, normalizeLevel(JSON.parse(text), id)],
  };
}
