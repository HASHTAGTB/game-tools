import { create } from "zustand";
import type { FileCompare, Version } from "@/shared/lib/diff/files";

/** The Changes view: one full-page popup for the two comparisons in the app (your unsaved changes, conflicts). A session says what to compare, what the two sides are called and what taking
 *  back a change (a review) or applying the picks (a merge) does. */

export type SideInfo = { label: string; color: string };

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
};

export const useDiff = create<DiffState>()(() => ({ session: null, pending: 0, armed: false }));
/** Which session the view shows: opening the same files again (a merge reopened) keeps the picks, and so what's
 *  pending. */
export const sessionKey = (s: DiffSession) => s.title + s.files.map((f) => f.path).join("|");
export const openDiff = (session: DiffSession) =>
  useDiff.setState((s) =>
    s.session && sessionKey(s.session) === sessionKey(session)
      ? { session }
      : { session, pending: 0, armed: false },
  );
export const closeDiff = () => useDiff.setState({ session: null, pending: 0, armed: false });

let disarm: ReturnType<typeof setTimeout> | undefined;
/** Close, unless picks are pending: then the first try only asks (for 3 s), the second drops them. */
export function requestClose() {
  const { pending, armed } = useDiff.getState();
  if (pending > 0 && !armed) {
    useDiff.setState({ armed: true });
    clearTimeout(disarm);
    disarm = setTimeout(() => useDiff.setState({ armed: false }), 3000);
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
export const useOutside = create<{ last: Outside | null }>()(() => ({ last: null }));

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
