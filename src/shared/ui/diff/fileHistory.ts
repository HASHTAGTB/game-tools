import type { Version } from "@/shared/lib/diff/files";
import type { Commit, FileVersion, HistorySource } from "@/shared/lib/history";
import { errorMessage } from "@/shared/lib/utils";
import { readText, removeFile, writeText } from "@/shared/lib/workspace";
import { docEditor, putText } from "@/shared/vault/useDocEditor";
import { when } from "../commit-info";
import { useHistory } from "../history-store";
import { CARD_MIN, CARD_OUT } from "../title-card";
import {
  openDiff,
  SIDES,
  useDiff,
  useHistoryWait,
  type DiffSession,
  type HistoryMode,
  type HistoryPane,
} from "./store";

/** A file's history in the Changes view: the commits that changed it on the left; on the right what the picked one
 *  changed (read-only), or its version against the file now, where changes can be taken back to it (Accept puts them
 *  into the file: into its editor as an edit undo takes back, when it's open). */

const OLD = { label: "Before", color: "var(--color-coral)" };
const THEN = { label: "This commit", color: "var(--color-caramel)" };

/** Open `path`'s history on commit `on` (the newest if left out; a commit that didn't change the file, a merge say,
 *  opens on the version the file had then). The view opens at once; a search that takes a while shows a title card
 *  with the date it's at, which goes as the history comes in (as a scene opens). Closed (or something else opened)
 *  meanwhile, it stays so. */
export async function openFileHistory(
  path: string,
  mode: HistoryMode,
  on?: Pick<Commit, "oid" | "time">,
) {
  const source = useHistory.getState().source;
  if (!source) return;
  let loading: DiffSession | null = null;
  const wait = (m: HistoryMode) => {
    mode = m;
    loading = {
      title: nameOf(path),
      // the sides the history will have (the commit's date isn't known yet)
      a: m === "changed" ? OLD : { ...THEN, color: OLD.color },
      b: m === "changed" ? THEN : SIDES.now,
      files: [],
      readOnly: true,
      verb: "",
      history: {
        versions: [],
        at: "",
        mode: m,
        go: (_, to) => wait(to),
        loading: true,
      },
      apply: async () => {},
    };
    openDiff(loading);
  };
  const card = startCard();
  wait(mode);
  // once the history is read: still wanted, and the card (if up) has been up long enough
  const ready = async () => {
    clearTimeout(card);
    await cardTime();
    return stillWaiting(loading);
  };
  try {
    const versions = await source
      .fileLog(path, (at) => useHistoryWait.setState({ at }))
      .catch(async (e: unknown) => {
        if (await ready())
          empty(path, noHistory(mode), `Can't read the history: ${errorMessage(e)}`);
        return null;
      });
    if (versions && stillWaiting(loading))
      await show(source, path, versions, startAt(versions, on), mode, ready);
  } finally {
    clearTimeout(card);
  }
}

/** How long a search runs before its card shows (a quicker one just opens: the dev server's takes ~25 ms), in ms. */
const CARD_AFTER = 200;

function startCard() {
  useHistoryWait.setState({ at: null, card: null });
  return setTimeout(
    () => useHistoryWait.setState({ card: "in", since: performance.now() }),
    CARD_AFTER,
  );
}

/** Until the card (if up) has been up CARD_MIN, so it doesn't blink. */
function cardTime() {
  const { card, since } = useHistoryWait.getState();
  const left = card === "in" ? CARD_MIN - (performance.now() - since) : 0;
  return new Promise<void>((r) => {
    setTimeout(r, Math.max(0, left));
  });
}

/** The history is in behind the card (hidden): next frame the card goes and the history falls into place (DiffView). */
function cardOut() {
  if (useHistoryWait.getState().card !== "in") return;
  requestAnimationFrame(() => {
    useHistoryWait.setState({ card: "out" });
    setTimeout(() => {
      if (useHistoryWait.getState().card === "out") useHistoryWait.setState({ card: null });
    }, CARD_OUT);
  });
}

/** The view still shows this wait (it wasn't closed, nor something else opened). */
const stillWaiting = (s: DiffSession | null) => !!s && useDiff.getState().session === s;

const nameOf = (path: string) => path.slice(path.lastIndexOf("/") + 1);

/** The version to open on: `on`'s, else the newest one made by then (`on` didn't change the file), else the newest. */
function startAt(versions: FileVersion[], on?: Pick<Commit, "oid" | "time">) {
  const v =
    (on &&
      (versions.find((x) => x.commit.oid === on.oid) ??
        versions.find((x) => x.commit.time <= on.time))) ||
    versions[0];
  return v?.commit.oid ?? "";
}

/** A history pane with no commits to pick. */
const noHistory = (mode: HistoryMode): HistoryPane => ({
  versions: [],
  at: "",
  mode,
  go: () => {},
});

/** Nothing to compare, and why (`history`: the commits still pickable). */
function empty(path: string, history: HistoryPane, why: string) {
  openDiff({
    title: nameOf(path),
    intro: why,
    a: OLD,
    b: THEN,
    files: [],
    readOnly: true,
    verb: "",
    history,
    apply: async () => {},
  });
  cardOut();
}

/** The file as it is now: in its editor if it's open there (unsaved edits too), else on disk (null: not there). */
const current = (path: string): Promise<Version> => {
  const view = docEditor(path);
  // readText answers null only when the file isn't there; a read that fails throws (shown, never taken as "no file")
  return view ? Promise.resolve(view.state.doc.toString()) : readText(path);
};

/** Put `text` into the file (null: delete it, unless it's open in an editor). */
async function putBack(path: string, text: Version) {
  const view = docEditor(path);
  if (view && text !== null) return putText(view, text);
  if (view) throw new Error(`${nameOf(path)} is open: close it first to delete it`);
  if (text === null) await removeFile(path);
  else await writeText(path, text);
}

/** The latest pick in a history (a commit or mode): an older one whose versions are read later doesn't show. */
let latestPick = 0;

async function show(
  source: HistorySource,
  path: string,
  versions: FileVersion[],
  oid: string,
  mode: HistoryMode,
  /** still wanted once the versions are read */
  ready: () => Promise<boolean>,
) {
  const i = versions.findIndex((v) => v.commit.oid === oid);
  const v = versions[i] as FileVersion | undefined;
  const history: HistoryPane = {
    versions,
    at: oid,
    mode,
    go: (to, m) => {
      const pick = ++latestPick;
      // still this history (not closed, nor another file's opened) and no newer pick made meanwhile
      const still = () =>
        Promise.resolve(
          pick === latestPick && useDiff.getState().session?.history?.versions === versions,
        );
      show(source, path, versions, to, m, still).catch(() => {});
    },
  };
  if (!v) {
    if (await ready()) empty(path, history, "Not in any commit yet.");
    return;
  }
  const before = versions[i + 1] as FileVersion | undefined;
  const read = (x: FileVersion | undefined) => (x ? source.read(x) : Promise.resolve(null));
  let a: Version, b: Version;
  try {
    [a, b] = await (mode === "changed"
      ? Promise.all([read(before), read(v)])
      : Promise.all([read(v), current(path)]));
  } catch (e) {
    if (await ready()) empty(path, history, `Can't read this version: ${errorMessage(e)}`);
    return;
  }
  if (!(await ready())) return;
  const then = {
    label: `${when(v.commit.time)}: ${v.commit.message}`,
    color: OLD.color,
  };
  openDiff({
    title: nameOf(path),
    a:
      mode === "changed"
        ? before
          ? { ...OLD, label: `Before (${when(before.commit.time)})` }
          : OLD
        : then,
    b: mode === "changed" ? THEN : SIDES.now,
    files: [{ path: mode === "changed" ? v.path : path, a, b }],
    readOnly: mode === "changed",
    verb: "Accept",
    history,
    apply: async ([o]) => {
      if (o?.changed) await putBack(path, o.text);
    },
  });
  cardOut();
}
