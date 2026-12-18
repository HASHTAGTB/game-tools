import { create } from "zustand";
import type { FileCompare, Version } from "@/shared/lib/diff/files";
import type { FileVersion } from "@/shared/lib/history";

/** The Changes view: one full-page popup for the comparisons in the app (your unsaved changes, conflicts, a file's
 *  history). A session says what to compare, what the two sides are called and what taking
 *  back a change (a review) or applying the picks (a merge) does. */

export type SideInfo = { label: string; color: string };

/** A file's history: what a commit changed, or that commit's version against the file now. */
export type HistoryMode = "changed" | "now";
export type HistoryPane = {
  /** the commits that changed the file, newest first */
  versions: FileVersion[];
  /** the commit shown */
  at: string;
  mode: HistoryMode;
  /** show another commit, or the other mode */
  go: (oid: string, mode: HistoryMode) => void;
  /** still looking for the commits (`useHistoryWait` has how far back it got) */
  loading?: boolean;
};

/** A file's history being looked for. `at`: the date of the commit the search is at (null: not started, or no word).
 *  `card`: the title card with that date, up ("in", since `since`) once the wait is long enough to show, then going
 *  ("out") as the history comes in behind it. */
export const useHistoryWait = create<{
  at: number | null;
  card: "in" | "out" | null;
  since: number;
}>()(() => ({ at: null, card: null, since: 0 }));

/** What a file of a merge comes to with the picks made: its text (null: no file), and whether it differs from side b. */
export type Outcome = {
  path: string;
  text: Version;
  changed: boolean;
  whole: "a" | "b" | "mixed";
  binary: boolean;
};

/** A review (every change starts on side b, your version; the ones moved to side a are taken back) or a merge (every
 *  clash must be picked; applying settles every file). Either way nothing is written until Accept. */
export type DiffSession = {
  title: string;
  /** A line beside the title, saying what's compared. */
  intro?: string;
  a: SideInfo;
  b: SideInfo;
  files: FileCompare[];
  /** The file shown first. */
  focus?: string;
  merge?: boolean;
  /** The Accept button's label. */
  verb: string;
  /** Write the picks. */
  apply: (outcomes: Outcome[]) => Promise<void>;
  /** Nothing to pick: no Accept, no sides to choose. */
  readOnly?: boolean;
  /** A file's history: its commits on the left instead of the files. */
  history?: HistoryPane;
  /** The commit box: a message, Save, Discard all. */
  save?: {
    message: string;
    /** friends saved too (mixed in when saving) */
    behind: boolean;
    run: (message: string) => void;
    discardAll: () => Promise<void>;
  };
};

type DiffState = {
  session: DiffSession | null;
  /** picks made but not accepted yet */
  pending: number;
  /** closing was asked once with picks pending: the next close drops them */
  armed: boolean;
  /** going elsewhere in a file's history (a commit's id, or a mode) was asked once with picks pending: asking for the
   *  same again drops them */
  armedFor: string | null;
};

export const useDiff = create<DiffState>()(() => ({
  session: null,
  pending: 0,
  armed: false,
  armedFor: null,
}));
/** Which session the view shows: opening the same files again (a merge reopened) keeps the picks, and so what's
 *  pending. */
export const sessionKey = (s: DiffSession) =>
  s.title +
  s.files.map((f) => f.path).join("|") +
  (s.history ? `@${s.history.at}:${s.history.mode}` : "");
export const openDiff = (session: DiffSession) =>
  useDiff.setState((s) =>
    s.session && sessionKey(s.session) === sessionKey(session)
      ? { session }
      : { session, pending: 0, armed: false, armedFor: null },
  );
export const closeDiff = () => {
  useHistoryWait.setState({ card: null });
  useDiff.setState({ session: null, pending: 0, armed: false, armedFor: null });
};

/** The warnings' timers: one each, so arming one never leaves the other armed for good. */
let disarmGo: ReturnType<typeof setTimeout> | undefined;
let disarmClose: ReturnType<typeof setTimeout> | undefined;

/** Go elsewhere in a file's history (`key`: where), unless picks are pending: then the first ask only arms (for 3 s),
 *  the second drops them. */
export function requestGo(key: string, go: () => void) {
  const { pending, armedFor } = useDiff.getState();
  if (pending > 0 && armedFor !== key) {
    useDiff.setState({ armedFor: key });
    clearTimeout(disarmGo);
    disarmGo = setTimeout(() => useDiff.setState({ armedFor: null }), 3000);
    return;
  }
  go();
}

/** Close, unless picks are pending: then the first try only asks (for 3 s), the second drops them. */
export function requestClose() {
  const { pending, armed } = useDiff.getState();
  if (pending > 0 && !armed) {
    useDiff.setState({ armed: true });
    clearTimeout(disarmClose);
    disarmClose = setTimeout(() => useDiff.setState({ armed: false }), 3000);
    return;
  }
  closeDiff();
}

// ---------------------------------------------------------------- changed elsewhere

/** Files someone else changed that a tool just took over (on disk, or pulled from GitHub): a notice saying so, with
 *  "See what changed" (the History popup) where the folder has git history. */
type Outside = { id: number; text: string };

let nextId = 1;
let timer: ReturnType<typeof setTimeout> | undefined;
export const useOutside = create<{ last: Outside | null }>()(() => ({
  last: null,
}));

/** Say that files changed elsewhere were reloaded (instead of the tool's own notice). */
export function noteOutside(text: string) {
  clearTimeout(timer);
  useOutside.setState({ last: { id: nextId++, text } });
  timer = setTimeout(() => useOutside.setState({ last: null }), 10_000);
}
export const dismissOutside = () => {
  clearTimeout(timer);
  useOutside.setState({ last: null });
};

/** The sides' names and colours, so every Changes view says the same. */
export const SIDES = {
  saved: { label: "Saved", color: "var(--color-coral)" },
  now: { label: "Your version", color: "var(--color-caramel)" },
  mine: { label: "Yours", color: "var(--color-caramel)" },
  theirs: { label: "Theirs", color: "var(--color-periwinkle)" },
} satisfies Record<string, SideInfo>;
