import type { PyodideInterface } from "pyodide";
import type { PyProxy } from "pyodide/ffi";
import { create } from "zustand";
import { extOf, fileName, joinPath, withoutExt } from "@/shared/lib/paths";
import { GAME_DIR } from "@/shared/lib/places";
import { limiter, serialQueue } from "@/shared/lib/toolState";
import { errorMessage } from "@/shared/lib/utils";
import {
  listDir,
  locationVersion,
  readBytes,
  readText,
  statFile,
  walkFiles,
} from "@/shared/lib/workspace";
import type { DrawList, Pictures } from "./draw";
import editorPy from "./editor.py?raw";
import { gameFiles, numberOf, versionOf, XP_DIR, type Ding, type Files, type Room } from "./level";

/** Satoru's real game, running in this tab: its Python files as they are in the vault, in Pyodide, with editor.py next
 *  to them. Its sizes, pictures, jumps, rules, versions and what each of them can have are asked from it, never written
 *  down again here. The levels go to it as the files they are saved as, and its own loader reads them. */

type Size = [number, number];
export type Look = {
  /** The world's name. */
  name: string;
  fenster: Record<string, string>;
  icon: Record<string, string>;
  /** An icon's picture starts this far left of what he stands on. */
  versatz: number;
  /** A file's colors: border, paper, corner, lines. */
  datei: [string, string, string, string];
  taskbar: string;
  /** From back to front. Each picture comes again after `alle` pixels, forever. */
  hintergrund: { bild: string; x: number; y: number; spiegel: boolean; alle: number }[];
};
export type GameVersion = {
  name: string;
  titel: string;
  /** Only a try, not a step of its own. */
  versuch: boolean;
  look: string;
  clippy: string;
  /** What its levels can have (`kann` in the game). */
  kann: string[];
  /** Every window and icon its levels can have. */
  teile: Pick<Ding, "art" | "bild">[];
  /** Its next world opens through a "Bilder" window. */
  tore: boolean;
};
/** One of the Clippys: his pictures, and where they are drawn from the middle of his feet (`kopf`: upside down). */
type ClippyLook = {
  bilder: Record<"steh" | "hoch" | "fall" | "ruf", string>;
  links: number;
  oben: number;
  kopf: number;
};
export type Catalog = {
  W: number;
  H: number;
  BODEN: number;
  /** How tall Clippy is. */
  KOPF: number;
  masse: { fenster: Record<string, Size>; icon: Record<string, Size> };
  looks: Record<string, Look>;
  clippys: Record<string, ClippyLook>;
  /** The worlds a level can have, besides the version's own look. */
  welten: string[];
  /** The bosses to pick from, for versions with several levels. */
  bosse: { name: string; titel: string }[];
  versionen: GameVersion[];
};
/** Every level of every version ("leben/2"): the files it could come from (it uses the first), its boss and their room. */
type Grid = Record<string, { quellen: string[]; boss: string; raum: Room }>;

export type Problem = {
  level: "error" | "warning";
  message: string;
  ids: string[];
  x: number | null;
};
/** Where Clippy was put. `an`: what he stands on ("^" in front: hangs under it, "": the taskbar), null: whatever is
 *  there. `auf`: windows that are open for him although they start closed. */
export type Spot = { x: number; hoch: number; an: string | null; auf: string };
/** What he sees from there: everything one move takes him to. `luft`: there's nothing to stand on. `hin`: the window he
 *  stands on has taken him this far. `landen`: every stretch he can come down on, or hang under. */
export type Sight = Spot & {
  an: string;
  hin: number;
  kopf: boolean;
  luft: boolean;
  landen: [from: number, to: number, hoch: number, under: boolean][];
  ziele: string[];
  dateien: string[];
  boden: Size[];
};
/** One way to one of them: how he gets off, and where he is picture by picture. `fahrt`: the travelling window he gets
 *  off, and how far it is by then. */
export type Way = {
  art: "sprung" | "x" | "knall" | "fahrt" | "bug";
  ab: number;
  fahrt: { id: string; hin: number } | null;
  punkte: Size[];
  kopf: boolean;
  an: string;
  auf: string;
};
type Frame = { malen: DrawList; x: number; y: number; popup: boolean };

type GameState = {
  status: "loading" | "ready" | "error";
  error: string;
  catalog: Catalog | null;
  pictures: Pictures;
  /** Counts up when the game's code was read again. */
  loads: number;
};
export const useGameCode = create<GameState>()(() => ({
  status: "loading",
  error: "",
  catalog: null,
  pictures: new Map(),
  loads: 0,
}));

const CODE_DIR = joinPath(XP_DIR, "spiel");
/** The game's pictures, and the photo the first version has as its background. */
const ART_DIRS = ["features/minigames/xp_platformer", "features/photos/xp_platformer"].map(
  (d) => `${GAME_DIR}/assets/${d}`,
);

let python: Promise<PyodideInterface> | undefined;
let editor: PyProxy | undefined;
let codeStamp = "";
/** The files Python has right now: path → text. */
let given = new Map<string, string>();
let givenFrom: Files | null = null;

async function startPython() {
  const at = new URL(`${import.meta.env.BASE_URL}pyodide/`, location.href).href;
  const { loadPyodide } = (await import(/* @vite-ignore */ `${at}pyodide.mjs`)) as {
    loadPyodide: (o: { indexURL: string }) => Promise<PyodideInterface>;
  };
  const py = await loadPyodide({ indexURL: at });
  const files = py.FS as { writeFile: (path: string, text: string) => void };
  files.writeFile("/home/pyodide/editor.py", editorPy);
  return py;
}

async function codeFiles() {
  const files = (await listDir(CODE_DIR))
    .filter((e) => e.kind === "file" && /\.(rpy|txt)$/.test(e.name))
    .map((e) => joinPath(CODE_DIR, e.name));
  const times = await Promise.all(files.map(statFile));
  return { files, stamp: files.map((f, i) => `${f}:${times[i]}`).join("\n") };
}

/** The pictures as they were read last: path → its change time and the picture (null: it can't be read, like the
 *  pointer Git LFS leaves until the file is pulled). */
let read = new Map<string, { time: number | null; img: ImageBitmap | null }>();
let pictures: Pictures = new Map();
/** There are hundreds of them, and the browser refuses requests when too many wait. */
const inTurn = limiter(100);

/** Pictures by the name the game uses (their path in assets/ without an extension). Only the ones that changed are read
 *  again; the same map as before if none did. */
async function loadPictures(): Promise<Pictures> {
  const files = (await Promise.all(ART_DIRS.map((d) => walkFiles(d))))
    .flat()
    .filter((f) => /^\.(webp|avif|png)$/.test(extOf(f)));
  let changed = files.length !== read.size;
  const now = await Promise.all(
    files.map((f) =>
      inTurn(async () => {
        const time = await statFile(f);
        const known = read.get(f);
        if (known && known.time === time) return [f, known] as const;
        changed = true;
        const bytes = await readBytes(f);
        const img = bytes && (await createImageBitmap(bytes).catch(() => null));
        return [f, { time, img }] as const;
      }),
    ),
  );
  if (!changed) return pictures;
  read = new Map(now);
  const root = `${GAME_DIR}/assets/`;
  pictures = new Map(
    now.flatMap(([f, { img }]) => (img ? [[withoutExt(f.slice(root.length)), img] as const] : [])),
  );
  return pictures;
}

/** The game's own two fonts, under the names draw.ts uses. */
const loadFonts = () =>
  Promise.all(
    [
      ["ClippyPixel", "ClippyPixel.ttf"],
      ["XpText", "Inter-Bold.ttf"],
    ].map(async ([name, file]) => {
      const bytes = await readBytes(`${GAME_DIR}/fonts/${file}`);
      if (bytes) document.fonts.add(await new FontFace(name, await bytes.arrayBuffer()).load());
    }),
  );

let fonts: Promise<unknown> | undefined;
/** The place all of this was read from: in another one, everything is read again. */
let place = -1;

/** Runs the game's code, if a file of it changed since the last time. Says if it did. */
async function loadCode(levelFiles: Files) {
  const { files, stamp } = await codeFiles();
  if (!files.length) throw new Error(`The vault has no ${CODE_DIR}.`);
  if (stamp === codeStamp) return false;
  python ??= startPython();
  const [py, code] = await Promise.all([
    python,
    Promise.all(
      files.map(async (f) => [`spiel/${fileName(f)}`, (await readText(f)) ?? ""] as const),
    ),
  ]);
  editor ??= py.pyimport("editor") as PyProxy;
  given = gameFiles(levelFiles);
  givenFrom = levelFiles;
  // until all of it went well, the next try starts over
  codeStamp = "";
  known = null;
  call("lade", py.toPy(Object.fromEntries([...code, ...given])));
  const catalog = ask("katalog") as Catalog;
  codeStamp = stamp;
  useGameCode.setState((s) => ({ catalog, loads: s.loads + 1 }));
  return true;
}

const oneByOne = serialQueue();
/** Loads the game with these files, and again what changed of it since: its code, its pictures. */
export const loadGame = (files: () => Files) => oneByOne(() => loadNow(files()));

async function loadNow(levelFiles: Files) {
  try {
    if (place !== locationVersion()) {
      place = locationVersion();
      codeStamp = "";
      read = new Map();
      fonts = undefined;
    }
    fonts ??= loadFonts();
    const [now] = await Promise.all([loadPictures(), fonts, loadCode(levelFiles)]);
    // the levels may have something in them that the code doesn't know: said here, not in the middle of drawing
    known = { ids: idsOf(levelFiles), grid: askGrid(levelFiles) };
    const s = useGameCode.getState();
    if (s.status !== "ready" || s.pictures !== now)
      useGameCode.setState({ status: "ready", error: "", pictures: now });
  } catch (e) {
    // a failed start is tried again the next time
    if (!editor) python = undefined;
    fonts = undefined;
    useGameCode.setState({ status: "error", error: errorMessage(e) });
  }
}

type Arg = string | number | boolean | null | undefined;
const call = (name: string, ...args: unknown[]): unknown =>
  (editor as unknown as Record<string, (...a: unknown[]) => unknown>)[name](...args);
/** Calls a function of editor.py that answers in JSON. */
const ask = (name: string, ...args: Arg[]): unknown => JSON.parse(call(name, ...args) as string);

/** Gives Python the files as they are now: only what changed since the last time. */
function give(files: Files) {
  if (files === givenFrom) return;
  givenFrom = files;
  const now = gameFiles(files);
  for (const path of given.keys()) if (!now.has(path)) call("level_datei", path);
  for (const [path, text] of now) if (given.get(path) !== text) call("level_datei", path, text);
  given = now;
}

let known: { ids: string; grid: Grid } | null = null;
const idsOf = (files: Files) =>
  JSON.stringify([files.levels.map((l) => l.id).sort(), files.bosses]);
function askGrid(files: Files): Grid {
  // the folder was closed: nothing to ask the game about
  if (!Object.keys(files.bosses).length) return {};
  give(files);
  return ask("raster") as Grid;
}
/** Which levels there are, where each comes from and who its boss is: that changes only when a file comes or goes, or
 *  with the list of bosses. New files the code doesn't know yet (a git pull brought both) leave it as it was: the code
 *  is on its way, and if that doesn't help, `loadGame` says so. */
export function gridOf(files: Files): Grid {
  const ids = idsOf(files);
  if (known?.ids !== ids) {
    let grid = known?.grid ?? {};
    try {
      grid = askGrid(files);
    } catch {
      // loadGame asks again
    }
    known = { ids, grid };
  }
  return known.grid;
}

/** What's wrong with a level ("leben/2"), as these files make it. */
export function check(files: Files, id: string) {
  give(files);
  return ask("pruefen", versionOf(id), numberOf(id)) as Problem[];
}
/** Clippy put down there, and what he can get to. `wayTo` asks about the last one. */
export function sightFrom(files: Files, id: string, { x, hoch, an, auf }: Spot) {
  give(files);
  const where = [versionOf(id), numberOf(id), x, hoch, auf] as const;
  return (an === null ? ask("sicht", ...where) : ask("sicht", ...where, an)) as Sight;
}
/** His way onto a thing ("": the taskbar) that comes down closest to x. */
export const wayTo = (thing: string, x: number) => ask("weg_zu", thing, x) as Way | null;

/** Where a test starts, just as Clippy would stand there on the board. Null: at the beginning. */
export type Start = Spot | null;

/** The one game being played: the version itself, as in Ren'Py. */
export const play = {
  start: (files: Files, id: string, at: Start) => {
    give(files);
    const level = [versionOf(id), numberOf(id)] as const;
    if (!at) call("starte", ...level);
    // Python takes a null for something else than its None: left out instead
    else call("starte", ...level, at.x, at.hoch, at.auf, ...(at.an === null ? [] : [at.an]));
  },
  /** The game's own R. */
  again: () => void call("von_vorn"),
  frame: (steps: number, dir: number, jump: boolean, clock: number) =>
    ask("bild", steps, dir, jump, clock) as Frame,
  toBoss: () => void call("zum_boss"),
  popup: (what: "maus" | "klick" | "taste", x: number, y = 0) => void call("popup", what, x, y),
};
