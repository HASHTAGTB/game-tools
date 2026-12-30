import { useEffect, useEffectEvent, type ReactNode } from "react";
import { create } from "zustand";
import bridge from "@/shared/play/bridge.rpy?raw";
import frameHtml from "@/shared/play/frame.html?raw";
import { RENPY } from "@/shared/play/version";
import { openDb, req } from "./idb";
import { modeOf } from "./modes";
import { extOf, isUnder, joinPath } from "./paths";
import { GAME_DIR, PLAY_DIR, SCENE_DIRS } from "./places";
import { errorMessage } from "./utils";
import { usePlaySettings } from "./playSettings";
import {
  localFiles,
  locationVersion,
  readBytes,
  readText,
  removeFile,
  writeBytes,
  type LocalFile,
  type Location,
} from "./workspace";

/** The Play view (shared/ui/play.tsx): the real game, run by Ren'Py's web engine in a sandboxed frame. The engine is
 *  part of the site (server/play.ts); the game is the one in the folder that's open, so it needs that folder on this
 *  computer. The frame (shared/play/frame.html) gets the scripts right away and reads pictures and sounds itself.
 *
 *  Loading the game takes the engine a few seconds, so it's done only once: the frame hands over the engine's memory
 *  as it is right after (the snapshot), and later starts go on from there, in about a second. Scenes that changed are
 *  handed to the game; only a change to anything else (game code, a new image) loads it again. A view that was just
 *  closed still has its game, stopped, so opening it again takes a moment. */

export const canPlay = (loc: Location | null) => !!loc?.ready && !modeOf(loc).remoteMedia;

/** Where a tool wants the game to start. */
type PlayFrom = {
  /** The scene file, in the story folder, and its text as it is in the editor. */
  path: string;
  text: string;
  line: number;
  /** What the game shows first there, as the tool draws it: it's there at once, until the game is. */
  still: ReactNode;
};
/** What a tool offers while it's open: where Play starts (null: the main menu), and what to do with the line the game
 *  was at when the view closes. */
type Offer = {
  label: string;
  from: () => PlayFrom | null;
  back: (path: string, line: number) => void;
};

type PlayState = {
  offer: Offer | null;
  open: boolean;
  /** Another one for every start, also of the same game. */
  start: number;
  /** Counts up for every new game (a new frame). */
  game: number;
  /** There's a game (its frame). */
  loaded: boolean;
  /** starting: nothing to see yet. */
  phase: "starting" | "playing" | "error";
  /** What's taking the time, or what went wrong. */
  message: string;
  /** What the game will show first (null: the main menu). */
  still: ReactNode;
  /** The main menu's picture, once there is one. */
  menu: string | null;
  /** The game's screen as it was when the view closed. */
  last: ImageBitmap | null;
  /** Why the game's saves couldn't be written; null: they are. */
  unsaved: string | null;
};
export const usePlay = create<PlayState>()(() => ({
  offer: null,
  open: false,
  start: 0,
  game: 0,
  loaded: false,
  phase: "starting",
  message: "",
  still: null,
  menu: null,
  last: null,
  unsaved: null,
}));
const STARTING = "Starting the game…";
const say = (message: string) => usePlay.setState({ message });
const fail = (message: string) => usePlay.setState({ phase: "error", message });

/** While the calling component is there (and `label` isn't null), Play starts at its place. */
export function useOfferPlay(label: string | null, from: Offer["from"], back: Offer["back"]) {
  const latestFrom = useEffectEvent(from);
  const latestBack = useEffectEvent(back);
  useEffect(() => {
    if (label === null) return;
    const offer: Offer = {
      label,
      from: () => latestFrom(),
      back: (path, line) => latestBack(path, line),
    };
    usePlay.setState({ offer });
    return () => usePlay.setState((s) => (s.offer === offer ? { offer: null } : {}));
  }, [label]);
}

// ---------------------------------------------------------------- the engine

const ENGINE = ["renpy.js", "renpy-pre.js", "renpy.wasm", "renpy-data.bin", "sdk.zip"];

/** The engine's files. The browser keeps them (its cache), so it's a download only once. */
async function getEngine() {
  const files = await Promise.all(
    ENGINE.map(async (name) => {
      const res = await fetch(`${import.meta.env.BASE_URL}renpy/${RENPY}/${name}`);
      if (!res.ok)
        throw new Error(
          `Couldn't get Ren'Py's web engine (${name}: ${res.status}). ${res.status === 500 ? await res.text() : ""}`,
        );
      return [name, await res.blob()] as const;
    }),
  );
  return Object.fromEntries(files);
}

// ---------------------------------------------------------------- kept for the next start

/** The game's compiled scripts: Ren'Py itself compiles the ones again whose script isn't the same any more. They make
 *  loading the game quicker when the snapshot is too old. */
type Compiled = [path: string, data: Uint8Array][];
/** The engine's memory with the game loaded, and which game that is. `about` is the frame's. */
type Snapshot = { about: object; blob: Blob; game: Stamps };

/** The main menu as the game drew it, and which game that was. */
type MenuPicture = { blob: Blob; game: Stamps };

/** Kept in this browser, not in the folder: it's 90 MB, only for speed, and new after every change to the game's code. */
type Kept = { compiled: Compiled; snapshot: Snapshot; menu: MenuPicture };
/** What each was made with; with another one it's of no use. */
const MADE_WITH: Record<keyof Kept, string> = {
  compiled: RENPY,
  snapshot: RENPY + bridge + frameHtml,
  menu: "1",
};

let dbp: Promise<IDBDatabase> | null = null;
async function keptStore(mode: IDBTransactionMode) {
  const db = await (dbp ??= openDb("game-tools-engine", (d) => d.createObjectStore("kept")));
  return db.transaction("kept", mode).objectStore("kept");
}

/** Only for speed, so without it, it goes on. */
async function readKept<K extends keyof Kept>(key: K): Promise<Kept[K] | null> {
  try {
    type Row = { madeWith: string; value: Kept[K] } | undefined;
    const row = await req<Row>((await keptStore("readonly")).get(key));
    return row?.madeWith === MADE_WITH[key] ? row.value : null;
  } catch {
    return null;
  }
}

async function keep<K extends keyof Kept>(key: K, value: Kept[K] | null) {
  try {
    await req((await keptStore("readwrite")).put({ madeWith: MADE_WITH[key], value }, key));
  } catch {
    /* made again next time */
  }
}

// ---------------------------------------------------------------- the game's files

/** The game's files by their path in the game folder. */
type Game = Map<string, LocalFile>;

/** Not part of the game: notes, saves, and what Ren'Py compiled on this computer. */
const NOT_GAME = /^(saves|cache)\/|\.(md|rpyc|rpymc)$/;
/** The files read while playing, as Ren'Py's list of files to get later wants them. */
const LATER: Record<string, string> = Object.fromEntries([
  ...[".avif", ".webp", ".png", ".jpg", ".jpeg", ".svg"].map((e) => [e, "image 0,0"]),
  ...[".opus", ".ogg", ".mp3", ".wav"].map((e) => [e, "music -"]),
]);
const kindOf = (path: string) => LATER[extOf(path).toLowerCase()];

async function readGame(): Promise<Game> {
  const game: Game = new Map();
  for (const [path, file] of await localFiles(GAME_DIR)) {
    const p = path.slice(GAME_DIR.length + 1);
    if (!NOT_GAME.test(p)) game.set(p, file);
  }
  if (!game.has("script.rpy"))
    throw new Error(`The story folder has no Ren'Py game (${GAME_DIR}).`);
  return game;
}

const sceneDirs = SCENE_DIRS.map((d) => d.slice(GAME_DIR.length + 1));
const isScene = (p: string) => p.endsWith(".rpy") && sceneDirs.some((d) => isUnder(p, d));

/** Which game it is: when each of its files changed. */
type Stamps = Map<string, number>;
const stampsOf = (game: Game): Stamps => new Map([...game].map(([p, f]) => [p, f.mtime]));
/** Under this many bytes a picture or sound may be what Git LFS leaves in place of one it hasn't downloaded. */
const TINY = 300;
/** The same for a snapshot, which knows pictures and sounds only by name: they're read when they're shown. Except the
 *  tiny ones: the game shows stand-ins if they aren't downloaded, so it's another game once they are. */
const snapshotStamps = (game: Game): Stamps =>
  new Map([...game].map(([p, f]) => [p, kindOf(p) && f.size >= TINY ? 0 : f.mtime]));

/** The scenes that changed since `old`; null: something else did too, so the game has to be loaded again. */
function changedScenes(old: Stamps, now: Stamps) {
  const names = new Set([...old.keys(), ...now.keys()]);
  const changed = [...names].filter((p) => old.get(p) !== now.get(p));
  return changed.every((p) => isScene(p) && now.has(p)) ? changed : null;
}

/** All the frame needs to start `game`, from the snapshot if there's one that fits. */
async function parcel(game: Game, snapshot: Snapshot | null) {
  const later = [...game].flatMap(([path, { from }]) =>
    kindOf(path) ? [{ path, from, later: true }] : [],
  );
  const [engine, saves, scripts, made] = await Promise.all([
    getEngine(),
    savedFiles(),
    snapshot ? [] : scriptFiles(game),
    snapshot ? [] : madeFiles(game),
  ]);
  return { engine, saves, files: [...later, ...scripts], made, ...(snapshot && { snapshot }) };
}

/** What the game needs right away. A picked folder's files are read here and now: the browser refuses one that changed
 *  after it was listed (a scene that's saved while the engine is on its way). */
async function scriptFiles(game: Game) {
  const read = async (file: Blob) => new Blob([await file.arrayBuffer()]);
  const files = await Promise.all(
    [...game].map(async ([path, { from }]) => {
      if (kindOf(path)) return [];
      if (typeof from === "string") return [{ path, from, later: false }];
      const now = await read(from).catch(async () => {
        const again = await readBytes(joinPath(GAME_DIR, path));
        return again && read(again);
      });
      return now ? [{ path, from: now, later: false }] : []; // (deleted meanwhile)
    }),
  );
  return files.flat();
}

/** The files that aren't in the folder. */
async function madeFiles(game: Game): Promise<[path: string, content: string | Uint8Array][]> {
  const compiled = (await readKept("compiled")) ?? [];
  const list = [...game.keys()].filter(kindOf).map((p) => `${p}\n${kindOf(p)}\n`);
  return [
    ["web_play_bridge.rpy", bridge],
    ["renpyweb_remote_files.txt", list.join("")],
    // a compiled script whose script is gone (renamed, deleted) would come back to life
    ...compiled.filter(([p]) => !/\.rpym?c$/.test(p) || game.has(p.slice(0, -1))),
  ];
}

// ---------------------------------------------------------------- saves and settings

/** What the game saved, or deleted, since the last time. */
type Saves = { write: [path: string, data: Uint8Array<ArrayBuffer>][]; gone: string[] };

/** What isn't in the folder yet; null: still to be deleted there. */
const unwritten = new Map<string, Blob | null>();
/** The story folder they belong to (`locationVersion`). */
let unwrittenOf = -1;
let writing: Promise<void> = Promise.resolve();

function keepSaves({ write, gone }: Saves) {
  forgetOthers();
  for (const [path, data] of write) unwritten.set(path, new Blob([data]));
  for (const path of gone) unwritten.set(path, null);
  void writeSaves();
}

/** Another story folder is open: what's left of the one before doesn't belong in it. */
function forgetOthers() {
  if (unwrittenOf !== locationVersion()) unwritten.clear();
  unwrittenOf = locationVersion();
}

/** One after the other: the game may save the same slot again meanwhile. What can't be written is tried again with the
 *  next save, or the next game. */
function writeSaves() {
  writing = writing.then(async () => {
    let unsaved: string | null = null;
    for (const [path, data] of unwritten) {
      const to = joinPath(PLAY_DIR, path);
      try {
        await (data ? writeBytes(to, data) : removeFile(to));
        if (unwritten.get(path) === data) unwritten.delete(path);
      } catch (e) {
        unsaved = errorMessage(e);
      }
    }
    usePlay.setState({ unsaved });
  });
  return writing;
}

/** All there are, for a new game. */
async function savedFiles() {
  forgetOthers();
  await writeSaves();
  const saves = new Map(
    [...(await localFiles(PLAY_DIR))].map(([path, { from, mtime }]) => [
      path.slice(PLAY_DIR.length + 1),
      { from, mtime },
    ]),
  );
  for (const [path, data] of unwritten)
    if (data) saves.set(path, { from: new File([data], path), mtime: Date.now() });
    else saves.delete(path);
  return [...saves].map(([path, file]) => ({ path, ...file }));
}

// ---------------------------------------------------------------- the game in the frame

/** What the game was started with, or has been handed since (it takes every command sooner or later, and the scenes of
 *  one it never got to go into the next, see frame.html); null: no game. */
let has: Stamps | null = null;
/** What its snapshot will be of. */
let loading: Stamps | null = null;
/** Runs while a game that starts from the snapshot hasn't given a sign of life. */
let waking: ReturnType<typeof setTimeout> | undefined;
/** After this long it won't any more: it takes about a second. */
const WAKES = 15_000;
/** What a new frame is waiting for. */
let starting: ReturnType<typeof parcel> | null = null;
/** The frame's window once its game takes commands. */
let ready: Window | null = null;
/** Sent as soon as it does. */
let waiting: object[] = [];
/** The turn whose command the game did last: what it says before that is about an earlier one. */
let done = 0;
/** Waits for the game's last picture. */
let gotLast: ((picture: ImageBitmap | null) => void) | null = null;
/** The place the game is at. */
let at: { path: string; line: number } | null = null;
/** Counts the openings: what an earlier one still waited for is dropped. */
let turn = 0;
let unload: ReturnType<typeof setTimeout> | undefined;

/** A path in the story folder as the game knows it. */
const inGame = (path: string) => path.slice(GAME_DIR.length + 1);

function send(command: object) {
  const mine = { ...command, turn };
  if (ready) ready.postMessage(mine, "*"); // a sandboxed page has no origin to name; it's our own frame
  else waiting.push(mine);
}

function dropGame() {
  awake();
  has = loading = starting = ready = at = null;
  waiting = [];
  usePlay.setState({ loaded: false });
}

/** The game can't go on; the next start is a new one. */
function broken(message: string) {
  if (!usePlay.getState().open) return dropGame(); // nobody's looking
  awake();
  has = ready = null;
  fail(message);
}

function awake() {
  clearTimeout(waking);
  waking = undefined;
}

/** The snapshot didn't work: without it from now on. */
async function loadAgain() {
  dropGame();
  await keep("snapshot", null);
  if (usePlay.getState().open) await openPlay();
}

// ---------------------------------------------------------------- the main menu's picture

/** The last one, read from this browser the first time it's needed. */
let menu: Promise<MenuPicture | null> | null = null;
/** The game that's in the view, for a picture that comes from it. */
let pictured: Stamps = new Map();

function showMenu(m: MenuPicture | null) {
  const old = usePlay.getState().menu;
  usePlay.setState({ menu: m && URL.createObjectURL(m.blob) });
  if (old) URL.revokeObjectURL(old);
}

/** Also called before it's needed, when the pointer comes to ▷. */
export const menuPicture = () =>
  (menu ??= readKept("menu").then((m) => {
    showMenu(m);
    return m;
  }));

function keepMenu(blob: Blob) {
  const m = { blob, game: pictured };
  menu = Promise.resolve(m);
  showMenu(m);
  void keep("menu", m);
}

/** What's different between the game as it is in the folder (`now`) and what there is to go on from: the game in the
 *  view (`running`), else the snapshot (`kept`). `scenes`: the ones changed since; null: it has to be loaded again. */
async function goOnFrom(now: Game) {
  const running = has && changedScenes(has, stampsOf(now));
  if (running) return { running: true, kept: null, scenes: running };
  const kept = await readKept("snapshot");
  return { running: false, kept, scenes: kept && changedScenes(kept.game, pictured) };
}

/** A new frame for the game: from the snapshot if it still fits (`scenes`), else loaded from the beginning. */
function newGame(now: Game, { kept, scenes }: Awaited<ReturnType<typeof goOnFrom>>) {
  dropGame();
  starting = parcel(now, scenes && kept);
  starting.catch(() => {}); // `giveGame` says it
  if (!scenes) {
    loading = pictured;
    say(kept ? "Loading the game again, because it changed…" : "Loading the game…");
  }
  usePlay.setState((s) => ({ loaded: true, game: s.game + 1 }));
}

/** Whether the main menu needs a new picture: there's none, or it's of the game before a change to more than scenes. */
async function wantsMenu() {
  const old = await menuPicture();
  return !(old && changedScenes(old.game, pictured));
}

const nextFrame = () =>
  new Promise((done) => {
    requestAnimationFrame(done);
  });

/** These scenes as they are in the folder. */
async function sceneTexts(paths: string[]) {
  const texts: Record<string, string> = {};
  for (const p of paths) texts[p] = (await readText(joinPath(GAME_DIR, p))) ?? "";
  return texts;
}

/** Opens the view and starts the game where the open tool offers. */
export async function openPlay() {
  const mine = ++turn;
  clearTimeout(unload);
  const from = usePlay.getState().offer?.from() ?? null;
  usePlay.setState({
    open: true,
    start: mine,
    phase: "starting",
    message: STARTING,
    still: from?.still ?? null,
    last: null,
  });
  // the one there is shows while the folder is read
  if (!from) void menuPicture();
  // two frames later the view is on its way, which nothing that loads can hold up then
  await nextFrame();
  await nextFrame();
  if (mine !== turn) return;
  try {
    const now = await readGame();
    pictured = snapshotStamps(now);
    const old = await goOnFrom(now);
    const files = await sceneTexts(old.scenes ?? []);
    const picture = !from && (await wantsMenu());
    if (mine !== turn) return;
    if (from) files[inGame(from.path)] = from.text;
    if (!old.running) newGame(now, old);
    has = stampsOf(now);
    // it gets the editor's text, which may never be saved: next time it needs the file's again
    if (from) has.set(inGame(from.path), NaN);
    at = null;
    send({
      files,
      start: from && { path: inGame(from.path), line: from.line },
      cache: usePlaySettings.getState().cache,
      picture,
    });
  } catch (e) {
    if (mine === turn) fail(errorMessage(e));
  }
}

/** The game's screen as it is now; null when it doesn't answer right away. */
const lastPicture = () =>
  new Promise<ImageBitmap | null>((done) => {
    gotLast = done;
    ready?.postMessage({ last: true }, "*");
    setTimeout(() => done(null), 100);
  });

/** Closes the view with the game's last picture, so the game itself can stop right away. */
export async function closePlay() {
  if (!usePlay.getState().open) return;
  const mine = ++turn;
  const last = usePlay.getState().phase === "playing" ? await lastPicture() : null;
  if (mine !== turn) return;
  const { offer, phase } = usePlay.getState();
  usePlay.setState({ open: false, last });
  if (at) offer?.back(joinPath(GAME_DIR, at.path), at.line);
  // one that failed isn't worth keeping
  if (phase === "error") dropGame();
  else send({ stop: true });
  dropLater();
}

/** A closed view keeps its game as long as the settings say. */
function dropLater() {
  clearTimeout(unload);
  const { keep: minutes } = usePlaySettings.getState();
  if (minutes !== null) unload = setTimeout(dropGame, minutes * 60_000);
}
usePlaySettings.subscribe(() => {
  if (has && !usePlay.getState().open) dropLater();
});

/** The frame is there: what it needs goes to it. */
async function giveGame(frame: Window) {
  const mine = starting;
  if (!mine) return;
  const { message } = usePlay.getState();
  const slow = setTimeout(() => {
    if (mine === starting) say("Getting Ren'Py's web engine (17 MB, only the first time)…");
  }, 1500);
  try {
    const all = await mine;
    if (mine !== starting) return;
    // where to start goes along: the game doesn't have to show its main menu first
    frame.postMessage({ ...all, commands: waiting }, "*");
    waiting = [];
    if ("snapshot" in all) waking = setTimeout(() => void loadAgain(), WAKES);
    say(message);
  } catch (e) {
    if (mine === starting) broken(errorMessage(e));
  } finally {
    clearTimeout(slow);
  }
}

type Told =
  | { type: "did"; turn: number }
  | { type: "at"; path: string; line: number }
  | { type: "error"; text: string }
  | { type: "loaded"; snapshot: Omit<Snapshot, "game">; compiled: Compiled }
  | ({ type: "saves" } & Saves)
  | { type: "menu"; picture: Blob }
  | { type: "last"; picture: ImageBitmap }
  | { type: "hello" | "crashed" | "close" };

/** A message from the frame `source`. */
export function heard(source: Window, told: Told) {
  switch (told.type) {
    case "hello":
      return void giveGame(source);
    case "loaded":
      if (loading) void keep("snapshot", { ...told.snapshot, game: loading });
      return void keep("compiled", told.compiled);
    case "saves":
      return keepSaves(told);
    case "menu":
      return keepMenu(told.picture);
    case "last":
      return gotLast?.(told.picture);
    case "close":
      return void closePlay();
    case "crashed":
      if (waking) return void loadAgain();
      return broken("The game stopped. Its log is in the browser's console.");
    case "error":
      return broken(told.text);
    case "did":
      awake(); // a sign of life, also from one that was told to stop right away
      done = told.turn;
      ready = source;
      for (const command of waiting) source.postMessage(command, "*");
      waiting = [];
      return;
    case "at":
      if (done !== turn || !usePlay.getState().open) return;
      at = { path: told.path, line: told.line };
      usePlay.setState({ phase: "playing" });
  }
}
