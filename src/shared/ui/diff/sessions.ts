import type { FileCompare, Version } from "@/shared/lib/diff/files";
import type { SaveEngine } from "@/shared/lib/saveEngine";
import { removeFile, writeText } from "@/shared/lib/workspace";
import type { ToolData } from "../tool-page";
import { plural } from "@/shared/lib/utils";
import { openDiff, SIDES, type DiffSession, type Outcome } from "./store";

/** The comparisons the app opens in the Changes view: reviewing unsaved changes, and merging files changed here and
 *  somewhere else. */

type Data = Pick<ToolData, "flush" | "reload">;

/** Write each file's text (null: delete the file). */
async function writeOut(outcomes: { path: string; text: Version }[]) {
  for (const o of outcomes) {
    if (o.text === null) await removeFile(o.path);
    else await writeText(o.path, o.text);
  }
}

/** What a review's Accept writes: the files that end up differing from your version. */
const taken = (outcomes: Outcome[]) => outcomes.filter((o) => o.changed);
const tookBack = (n: number) => `Took back changes in ${plural(n, "file")}`;

/** Your unsaved changes against the last save. Changes moved to the saved side are taken back on Accept; `save`
 *  adds the commit box. */
export async function reviewSaved(
  engine: SaveEngine,
  data: Data,
  opts: { focus?: string; save?: DiffSession["save"] } = {},
) {
  await data.flush();
  openDiff({
    title: "Changes",
    a: { ...SIDES.saved, label: engine.savedLabel },
    b: SIDES.now,
    files: await engine.pendingVersions(),
    focus: opts.focus,
    verb: "Accept",
    save: opts.save,
    apply: async (outcomes) => {
      const all = taken(outcomes);
      if (!all.length) return;
      // whole files back as last saved (images too), the rest as picked
      const whole = all.filter((o) => o.whole === "a" || o.binary);
      if (whole.length) await engine.discard(whole.map((o) => o.path));
      await writeOut(all.filter((o) => !whole.includes(o)));
      await data.reload(tookBack(all.length));
    },
  });
}

/** How one conflicted file was settled: its text (null: no file), or a whole side. */
type Settle = (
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
    verb: "Use this merge",
    apply: async (outcomes) => {
      for (const o of outcomes) await settleOne(o.path, o);
      await after?.();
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
