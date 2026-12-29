import { create } from "zustand";
import type { FileCompare } from "@/shared/lib/diff/files";
import {
  createFileSync,
  reloadedText,
  syncActions,
  syncState,
  type FileConflict,
  type Resolution,
} from "@/shared/lib/fileSync";
import { usePick } from "@/shared/lib/usePick";
import { browserPrefs, debounce, noticeSetter, whenHidden } from "@/shared/lib/toolState";
import { errorMessage } from "@/shared/lib/utils";
import { getLocation, NeedsPermission, type Location } from "@/shared/lib/workspace";
import { noteOutside } from "@/shared/ui/diff/store";
import { loadGame, gridOf, useGameCode, type GameVersion, type Start } from "./xp-platformer/game";
import {
  applyFile,
  filesOf,
  labelOf,
  levelPaths,
  levelText,
  NO_FILES,
  versionOf,
  type Files,
  type Level,
  type Room,
} from "./xp-platformer/level";
import { useBoard } from "./xp-platformer/view";

/** What's selected on the board: ids of windows, icons and files, or one of "hole:0", "world:0", "end"
 *  (the level itself). */
export type Selected = readonly string[];

type State = {
  loc: Location | null;
  loaded: boolean;
  /** The level files there are. A version's level without one uses that of the version before (`gridOf`). */
  files: Files;
  /** The open level: version and number, "leben/2", whether it has a file of its own or not. */
  openId: string | null;
  /** The overview over the board is there (Overview). */
  overview: boolean;
  selection: Selected;
  /** The game runs instead of the board, started here ("begin": from the start). */
  playing: { at: Start } | null;
  conflicts: FileConflict[];
  error: string | null;
  notice: string | null;
  canUndo: boolean;
  canRedo: boolean;
};

type Actions = {
  init: () => () => void;
  load: () => Promise<void>;
  reload: (msg: string) => Promise<void>;
  flush: () => Promise<void>;
  revert: (drop: () => Promise<void>) => Promise<void>;
  open: (id: string | null) => void;
  toggleOverview: () => void;
  /** Drops a level's own file: it's the one of the version before again. */
  dropOwn: (id: string) => void;
  /** Change the open level. `fn` gets a copy it may mutate. One that has no file of its own gets it with the first
   *  change, so the versions before stay as they are. Edits with the same `key` shortly after each other are one undo
   *  step; a key starting with "drag" is one step however long it takes. */
  edit: (fn: (l: Level) => void, key?: string) => void;
  /** The levels a version has from now on, in order: whose map each has now, and its boss. Opens the `open`th. */
  arrange: (version: string, order: Slot[], open: number) => void;
  undo: () => void;
  redo: () => void;
  select: (s: Selected) => void;
  play: (at: Start) => Promise<void>;
  stop: () => void;
  resolveConflict: (path: string, keep: Resolution) => void;
  conflictVersions: (path: string) => FileCompare | null;
  setError: (msg: string | null) => void;
  setNotice: (msg: string | null) => void;
};

export type Slot = { map: string; boss: string };

const prefs = browserPrefs("trash-games", (p) => ({
  openId: typeof p.openId === "string" ? p.openId : null,
  overview: p.overview !== false,
}));

export const useTrash = create<State & Actions>()((set, get) => {
  const autosave = debounce(() => get().flush(), 400);

  let past: Files[] = [];
  let future: Files[] = [];
  let lastKey: string | undefined;
  let lastAt = 0;
  const setFiles = (files: Files, from?: Files | "clear") => {
    if (from === "clear") past = future = [];
    else if (from) {
      past = [...past.slice(-199), from];
      future = [];
    }
    set({ files, canUndo: past.length > 0, canRedo: future.length > 0 });
    if (get().loaded) autosave.schedule();
  };

  const sync = createFileSync<Files>({
    empty: NO_FILES,
    get: () => get().files,
    set: (files) => setFiles(files, "clear"),
    files: filesOf,
    applyFile,
    list: levelPaths,
    label: labelOf,
    ...syncState(get, set),
    onReloaded: (labels) => {
      noteOutside(reloadedText(labels, "levels"));
      // a git pull may have brought new code with them
      void loadGame(() => get().files);
    },
  });

  const step = (from: Files[], to: Files[]) => {
    const files = from.pop();
    if (!files) return;
    lastKey = undefined;
    to.push(get().files);
    setFiles(files);
    set({ selection: [] });
  };

  return {
    loc: null,
    loaded: false,
    files: NO_FILES,
    ...prefs.read(),
    selection: [],
    playing: null,
    conflicts: [],
    error: null,
    notice: null,
    canUndo: false,
    canRedo: false,

    init: () => {
      if (get().loaded && sync.current()) {
        void sync.check();
        void loadGame(() => get().files);
      } else void get().load();
      return sync.watch(() => get().loaded);
    },

    load: async () => {
      try {
        const loc = await getLocation();
        set({ loc });
        if (!loc.ready) {
          sync.reset();
          setFiles(NO_FILES, "clear");
          set({ loaded: false });
          return;
        }
        const broken = await sync.load();
        set({
          loaded: true,
          error: broken.length
            ? `These files couldn't be read and are left alone: ${broken.join(", ")}`
            : null,
        });
        await loadGame(() => get().files);
      } catch (e) {
        if (e instanceof NeedsPermission)
          return set((s) => ({ loc: s.loc && { ...s.loc, ready: false } }));
        set({ error: `Could not load the levels: ${errorMessage(e)}` });
      }
    },

    ...syncActions(get, autosave, sync),

    open: (openId) => {
      set({ openId, selection: [], playing: null });
      // what's in hand may be something the other version can't have
      useBoard.getState().set({ clippy: null, stamp: null });
      prefs.write({ ...prefs.read(), openId });
    },
    toggleOverview: () => {
      const overview = !get().overview;
      set({ overview });
      prefs.write({ ...prefs.read(), overview });
    },
    dropOwn: (id) => {
      lastKey = undefined;
      const { files } = get();
      setFiles({ ...files, levels: files.levels.filter((l) => l.id !== id) }, files);
    },

    edit: (fn, key) => {
      const { files, openId } = get();
      const before = openId && levelAt(files, openId);
      if (!before) return;
      const after = structuredClone(before);
      fn(after);
      if (JSON.stringify(after) === JSON.stringify(before)) return;
      const own = before.id === openId;
      after.id = openId;
      const now = Date.now();
      const merge =
        key !== undefined &&
        key === lastKey &&
        (key.startsWith("drag") || now - lastAt < 1500) &&
        past.length > 0;
      lastKey = key;
      lastAt = now;
      const levels = own
        ? files.levels.map((l) => (l === before ? after : l))
        : [...files.levels, after];
      setFiles({ ...files, levels }, merge ? undefined : files);
    },
    arrange: (version, order, open) => {
      lastKey = undefined;
      const { files } = get();
      setFiles(arranged(files, version, order), files);
      get().open(`${version}/${open}`);
    },
    undo: () => step(past, future),
    redo: () => step(future, past),

    select: (selection) => set({ selection }),

    play: async (at) => {
      // Satoru's code may have changed since: the test runs what's on disk now
      await loadGame(() => get().files);
      if (useGameCode.getState().status === "ready") set({ playing: { at } });
    },
    stop: () => set({ playing: null }),

    resolveConflict: (path, keep) => sync.resolve(path, keep),
    conflictVersions: (path) => sync.versions(path),
    setError: (error) => set({ error }),
    setNotice: noticeSetter(set),
  };
});

/** The map a level uses: its own, or that of the version it has it from. */
function levelAt(files: Files, id: string) {
  const source = gridOf(files)[id]?.quellen[0];
  return files.levels.find((l) => l.id === source);
}

/** The files with a version's levels in this order. A level gets a file of its own only where it would otherwise be
 *  another one than it was. */
function arranged(files: Files, version: string, order: Slot[]): Files {
  const maps = order.map((o) => files.levels.find((l) => l.id === o.map)!);
  const { [version]: _, ...others } = files.bosses;
  const bosses = { ...others, [version]: order.map((o) => o.boss) };
  const levels = files.levels.filter((l) => versionOf(l.id) !== version);
  // one after the other: level 2 may come from the new level 1
  for (const [i, map] of maps.entries()) {
    const id = `${version}/${i + 1}`;
    // a list of its own each time: the game is only asked again when it's a new one
    const without = levelAt({ levels: [...levels], bosses }, id);
    if (!without || levelText(without) !== levelText(map)) levels.push({ ...map, id });
  }
  const next: Files = { levels, bosses };
  // the same bosses as the version before: it goes on following that one
  const list = (f: Files) =>
    Object.entries(gridOf(f))
      .filter(([id]) => versionOf(id) === version)
      .map(([, c]) => c.boss)
      .join(" ");
  const following = { ...next, bosses: others };
  return Object.keys(others).length && follows(version, others) && list(following) === list(next)
    ? following
    : next;
}

/** Is there a version before this one that has a list of bosses? Without one the game wouldn't know how many. */
function follows(version: string, bosses: Files["bosses"]) {
  const names = useGameCode.getState().catalog?.versionen.map((v) => v.name) ?? [];
  return names.slice(0, names.indexOf(version)).some((n) => bosses[n]);
}

/** The open level: its map, and where in the game it is. */
export type Open = {
  id: string;
  level: Level;
  version: GameVersion;
  room: Room;
  boss: string;
};

/** Null while the game isn't there yet, or when nothing (that still exists) is open. */
export function useOpen(): Open | null {
  const { files, openId } = usePick(useTrash, "files", "openId");
  const { status, catalog } = usePick(useGameCode, "status", "catalog", "loads");
  if (status !== "ready" || !openId) return null;
  const version = catalog?.versionen.find((v) => v.name === versionOf(openId));
  const cell = version && gridOf(files)[openId];
  const level = cell && levelAt(files, openId);
  return level ? { id: openId, level, version, room: cell.raum, boss: cell.boss } : null;
}

whenHidden(() => useTrash.getState().flush());
