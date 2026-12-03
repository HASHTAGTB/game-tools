import type { FileCompare, Version } from "@/shared/lib/diff/files";
import type { SaveEngine } from "@/shared/lib/saveEngine";
import { plural } from "@/shared/lib/utils";
import { removeFile, writeText } from "@/shared/lib/workspace";
import type { ToolData } from "../tool-page";
import { openDiff, SIDES, type Outcome } from "./store";

/** The comparisons the app opens in the Changes view. Each writes the tool's edits out first, so "now" is now, and
 *  reloads the tool after applying, so it shows what was put back. */

type Data = Pick<ToolData, "flush" | "reload">;

/** Write each outcome's text (null: delete the file). */
async function writeOut(outcomes: Outcome[]) {
  for (const o of outcomes) {
    if (o.text === null) await removeFile(o.path);
    else await writeText(o.path, o.text);
  }
}

const undone = (n: number) => `Undid changes in ${plural(n, "file")}`;

/** Every unsaved change, against the saved version it started from. Going back drops that change. */
export async function reviewSaved(engine: SaveEngine, data: Data, focus?: string) {
  await data.flush();
  const files = await engine.pendingVersions();
  openDiff({
    title: "What you'll save to GitHub",
    intro: `Your edits since the last save. Click a side to use it: going back to “${engine.savedLabel}” drops that edit.`,
    a: { ...SIDES.saved, label: engine.savedLabel },
    b: SIDES.now,
    files,
    focus,
    apply: {
      verb: "Drop",
      run: async (outcomes) => {
        const whole = outcomes.filter((o) => o.whole === "a" || o.binary);
        await engine.discard(whole.map((o) => o.path));
        await writeOut(outcomes.filter((o) => !whole.includes(o)));
        await data.reload(`Dropped edits in ${plural(outcomes.length, "file")}`);
      },
    },
  });
}

/** Files someone else changed that a tool took over: how they were, how they are. Going back undoes their change here. */
export function reviewOutside(data: Data, files: FileCompare[]) {
  openDiff({
    title: "Changed somewhere else",
    intro:
      "Someone (another tab, Obsidian, a git pull, GitHub) changed these files and the tool loaded them. Going back to “Before” undoes that change here.",
    a: SIDES.before,
    b: { ...SIDES.now, label: "Their change" },
    files,
    apply: {
      verb: "Undo",
      run: async (outcomes) => {
        await data.flush();
        await writeOut(outcomes);
        await data.reload(undone(outcomes.length));
      },
    },
  });
}

/** How one conflicted file was settled: its text (null: no file), or a whole side. */
export type Settle = (
  path: string,
  how: { text: Version; whole: Outcome["whole"]; binary: boolean },
) => void | Promise<void>;

/** Files changed here and somewhere else: what only one side changed is merged already; clashes are picked. */
export function openMerge(
  files: FileCompare[],
  settleOne: Settle,
  after?: () => Promise<void>,
  intro?: string,
) {
  openDiff({
    title:
      files.length === 1
        ? "Changed here and somewhere else"
        : `${files.length} files changed here and somewhere else`,
    intro:
      intro ??
      "Someone else changed the same file while you were editing it. What only one of you changed is merged already; where you both changed the same thing, pick a side.",
    a: SIDES.mine,
    b: SIDES.theirs,
    files,
    merge: true,
    apply: {
      verb: "Use this merge",
      run: async (outcomes) => {
        for (const o of outcomes) await settleOne(o.path, o);
        await after?.();
      },
    },
  });
}

/** The files a save or update stopped at, because someone pushed them meanwhile. Settled files count as merged;
 *  then `retry` runs the save or update again. */
export async function mergeSaved(
  engine: SaveEngine,
  data: Data,
  paths: string[],
  retry: () => Promise<void>,
  what = "Then it's saved.",
) {
  const files = await engine.conflictVersions(paths);
  openMerge(
    files,
    async (path, how) => {
      if (how.binary)
        return how.whole === "b" ? engine.takeTheirs([path]) : engine.keepMine([path]);
      await engine.settle(path, how.text);
    },
    async () => {
      await data.reload("Merged with the changes on GitHub");
      await retry();
    },
    `Someone saved these files to GitHub since you started editing them. What only one of you changed is merged already; where you both changed the same thing, pick a side. ${what}`,
  );
}
