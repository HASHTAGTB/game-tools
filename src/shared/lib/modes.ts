import { useEffect, useState } from "react";
import { githubEngine } from "./github";
import { REPO } from "./githubApi";
import type { HistorySource } from "./history";
import type { SaveEngine } from "./saveEngine";
import type { Location } from "./workspace";

/** The ways of working, and everything that differs between them, in one place. Where the files are is workspace.ts's
 *  part; how unsaved changes reach GitHub is the engines' (saveEngine.ts). Everything else asks this table instead of
 *  checking the mode itself. */
export type Mode = "server" | "folder" | "folder-github" | "github";

type ModeInfo = {
  /** How unsaved changes get to GitHub (the sidebar's Save box). null: the tools write straight to disk and that's
   *  all (Ctrl+S only writes). */
  engine: (() => Promise<SaveEngine>) | null;
  /** Where the History popup reads commits: the folder's own .git (null: no local git, no History button). */
  history: (() => Promise<HistorySource>) | null;
  /** Unsaved changes wait in this browser, not in files: signing out of GitHub drops them. */
  editsInBrowser: boolean;
  /** The game's media comes over the network: pickers show only the prepared thumbnails, never whole images. */
  remoteMedia: boolean;
  /** The Reload button's tooltip, and what it says after. */
  reload: { label: string; done: string };
  /** The end of a "delete a file?" message: whether it can come back. */
  undoNote: string;
  /** What the mode is, in the Data folder popup. `who`: ", signed in as …" or "". */
  about(who: string): string;
};

const folderAbout = () =>
  "The tools read and write this folder directly. Every tool keeps its files in its .game-tools folder.";
const inGit = "Git history still has it if it was saved.";
const fromDisk = { label: "Reload from disk (e.g. after git pull)", done: "Reloaded from disk" };

const MODES: Record<Mode, ModeInfo> = {
  server: {
    engine: null,
    history: () => import("./history").then((m) => m.serverHistory),
    editsInBrowser: false,
    remoteMedia: false,
    reload: fromDisk,
    undoNote: "This can't be undone.",
    about: folderAbout,
  },
  folder: {
    engine: null,
    history: () => import("./git/history").then((m) => m.folderHistory),
    editsInBrowser: false,
    remoteMedia: false,
    reload: fromDisk,
    undoNote: "This can't be undone unless the vault is in git.",
    about: folderAbout,
  },
  "folder-github": {
    // git in the browser is big: loaded the first time a synced folder is used
    engine: () => import("./git/sync").then((m) => m.folderEngine),
    history: () => import("./git/history").then((m) => m.folderHistory),
    editsInBrowser: false,
    remoteMedia: false,
    reload: fromDisk,
    undoNote: inGit,
    about: (who) =>
      `Your clone of ${REPO.owner}/${REPO.repo}${who}. Edits are written to the folder; Save to GitHub commits and pushes them, Get updates pulls.`,
  },
  github: {
    engine: () => Promise.resolve(githubEngine),
    history: null,
    editsInBrowser: true,
    remoteMedia: true,
    reload: { label: "Reload from GitHub", done: "Reloaded from GitHub" },
    undoNote: inGit,
    about: (who) =>
      `${REPO.owner}/${REPO.repo} (${REPO.branch})${who}. Edits wait in this browser until you save them to GitHub.`,
  },
};

/** What a location's mode does; before the location is known, the dev server's (nothing extra). */
export const modeOf = (loc: Location | null): ModeInfo => MODES[loc?.mode ?? "server"];

// ---------------------------------------------------------------- the save engine in use

const loading = new Map<Mode, Promise<SaveEngine>>();
const loaded = new Map<Mode, SaveEngine>();

function load(mode: Mode) {
  const get = MODES[mode].engine;
  if (!get || loading.has(mode)) return;
  loading.set(
    mode,
    get().then(
      (e) => {
        e.start();
        loaded.set(mode, e);
        return e;
      },
      (e) => {
        loading.delete(mode);
        throw e;
      },
    ),
  );
}

/** The save engine of the location's mode once it's ready (loaded the first time, then right away on every tool
 *  page). Starting it keeps `useSaveStatus` current. Null for modes without one, and until loaded. */
export function useSaveEngine(loc: Location | null): SaveEngine | null {
  const mode = loc?.ready ? loc.mode : null;
  const [, loadedNow] = useState(0);
  useEffect(() => {
    if (!mode || loaded.has(mode)) return;
    load(mode);
    loading.get(mode)?.then(
      () => loadedNow((n) => n + 1),
      () => {},
    );
  }, [mode]);
  return mode ? (loaded.get(mode) ?? null) : null;
}

/** The end of a "delete a file?" message: whether it can come back, by where the data is. */
export const undoNote = (loc: Location | null) => modeOf(loc).undoNote;
