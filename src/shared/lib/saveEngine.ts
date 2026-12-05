import { create } from "zustand";

/** What the sidebar's Save box and the Changes view work with, the same for both modes that save to GitHub:
 *  GitHub only (github.ts: unsaved changes wait in this browser) and the synced folder (git/sync.ts: unsaved changes
 *  are the folder's files that differ from the last commit). modes.ts says which mode has which. */

export type SaveResult =
  /** `missing`: files whose media GitHub's Git LFS doesn't have (pushed without git-lfs): they were left as their
   *  pointer, the rest came in. */
  { ok: true; files: number; sha: string; missing?: string[] } | { ok: false; conflicts: string[] };

/** One file in the Changes view: two sides (`a`, `b`), and for a merge where both started (`o`). */
export type Versions = {
  path: string;
  a: string | null;
  b: string | null;
  o?: string | null;
  binary: boolean;
};

export type SaveEngine = {
  /** What side `a` of "See changes" is: where unsaved changes start from. */
  savedLabel: string;
  /** Begin keeping `useSaveStatus` current. Called once, when the mode is in use. */
  start(): void;
  /** Look at GitHub (and the folder) again now, for "Reload". */
  refresh(): Promise<void>;
  /** Commit every unsaved change and put it on GitHub. Stops, changing nothing, on files GitHub changed too. */
  save(message: string): Promise<SaveResult>;
  /** Bring GitHub's newest commits in, keeping unsaved changes ("Get updates"). Only where they don't show up on
   *  their own: the synced folder. */
  pull?(): Promise<SaveResult>;
  /** Drop unsaved changes (all, or just `paths`). */
  discard(paths?: string[]): Promise<void>;
  pendingVersions(): Promise<Versions[]>;
  conflictVersions(paths: string[]): Promise<Versions[]>;
  /** Settle a conflicted file with this text (null: deleted); the next save takes it as merged. */
  settle(path: string, text: string | null): Promise<void>;
  keepMine(paths: string[]): Promise<void>;
  takeTheirs(paths: string[]): Promise<void>;
};

/** What the sidebar shows, written by the engine in use. */
export const useSaveStatus = create<{
  /** Files with unsaved changes. */
  paths: string[];
  /** Commits here that aren't on GitHub yet (made with git, or a save whose push failed): saving pushes them. */
  unpushed: boolean;
  /** GitHub has commits that aren't here yet ("Get updates" is highlighted). */
  behind: boolean;
  /** Why the changes can't be shown (the folder is on another branch, …). */
  problem: string | null;
}>()(() => ({ paths: [], unpushed: false, behind: false, problem: null }));

/** A commit message naming what changed, e.g. "Update timeline, prompt-builder". */
export function defaultMessage(paths: string[]) {
  const parts = new Set(
    paths.map((p) => {
      const [top, tool] = p.split("/");
      return top === ".game-tools"
        ? tool?.endsWith(".json")
          ? tool.replace(/\.json$/, "")
          : tool
        : top;
    }),
  );
  return `Update ${[...parts].join(", ")}`;
}
