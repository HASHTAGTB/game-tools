import { Dialog } from "@base-ui/react/dialog";
import { X } from "lucide-react";
import {
  useEffect,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
  type CSSProperties,
  type RefObject,
} from "react";
import {
  indexNames,
  statusOf,
  type FileCompare,
  type FileDiff,
  type Names,
} from "@/shared/lib/diff/files";
import { cn } from "@game-tools/ui/cn";
import { errorMessage, plural } from "@/shared/lib/utils";
import { readText, TOOLS_DIR, walkFiles } from "@/shared/lib/workspace";
import { Button } from "@game-tools/ui/button";
import { IconButton } from "@game-tools/ui/icon-button";
import { cascade, rise } from "@game-tools/ui/flair";
import { bloomCls } from "@game-tools/ui/motion";
import { Segmented } from "@game-tools/ui/segmented";
import { CommitRow, useAuthorColors } from "../commit-info";
import { CARD_OUT, TitleCard } from "../title-card";
import { CommitBox } from "./CommitBox";
import { FileBox, SideTabs, type FilePicks, type Sides } from "./FileBox";
import { FileTree, type TreeItem } from "./FileTree";
import { FileSlot, peekShown, shownOf } from "./lazy";
import { outcomeOf, usePicks, type SessionPicks } from "./picks";
import {
  closeDiff,
  requestClose,
  requestGo,
  sessionKey,
  useDiff,
  useHistoryWait,
  type DiffSession,
  type HistoryMode,
  type HistoryPane,
} from "./store";

/** The Changes view (see ./store.ts), laid out like GitHub's split diff: the changed files as a tree on the left, every
 *  file one under the other on the right, side a | side b. Clicking a change's lines picks that side for it; tabs pick
 *  a side for a whole file (its bar) or for everything (the top bar). Nothing is written until Accept. A review shows
 *  your unsaved changes (right) against the last save (left); a merge needs every clash picked. */
export function DiffView() {
  const session = useDiff((s) => s.session);
  return (
    <Dialog.Root
      open={!!session}
      onOpenChange={(open) => {
        if (!open) requestClose();
      }}
    >
      <Dialog.Portal>
        <Dialog.Backdrop className="fixed inset-0 z-50 bg-black/55 transition-opacity duration-200 data-starting-style:opacity-0 data-ending-style:opacity-0" />
        {/* the page's :focus-visible outline isn't in a layer, so only an inline style turns it off for these two */}
        <Dialog.Popup
          initialFocus={() => document.querySelector("#diff-pane")}
          style={{ outline: "none" }}
          className={cn(
            "fixed inset-0 z-50 flex flex-col overflow-hidden bg-ink font-talk text-sm text-paper outline-hidden sm:inset-4 sm:rounded-lg sm:border sm:border-ink-line sm:shadow-panel lg:inset-8",
            bloomCls,
          )}
        >
          {session && <Session key={sessionKey(session)} session={session} />}
          {session?.history && <HistoryCard />}
        </Dialog.Popup>
      </Dialog.Portal>
    </Dialog.Root>
  );
}

/** Names of characters, threads, … for a merge's JSON read by meaning, so ids show as names. */
function useNames(session: DiffSession) {
  const [extra, setExtra] = useState<Names>(() => new Map());
  const merge = !!session.merge;
  useEffect(() => {
    if (!merge) return;
    let live = true;
    walkFiles(TOOLS_DIR)
      .then((ps) =>
        Promise.all(
          ps.filter((p) => p.endsWith(".json")).map((p) => readText(p).catch(() => null)),
        ),
      )
      .then((ts) => {
        if (live) setExtra(indexNames(ts.map(parseOrNull)));
      })
      .catch(() => {});
    return () => {
      live = false;
    };
  }, [merge]);
  return useMemo(() => {
    if (!merge) return extra;
    const docs = session.files
      .flatMap((f) => [f.o, f.a, f.b])
      .filter((t) => typeof t === "string" && t.trimStart().startsWith("{"));
    return indexNames(docs.map(parseOrNull), new Map(extra));
  }, [session, extra, merge]);
}

const parseOrNull = (t: string | null | undefined) => {
  try {
    return t && JSON.parse(t);
  } catch {
    return null;
  }
};

/** What the header says and does: clashes left (merge), files Accept changes (review), picks Accept would drop, the
 *  side everything uses. */
type Tally = {
  open: number;
  files: number;
  made: number;
  everything: "a" | "b" | undefined;
};

/** The files compared and the picks: what the header counts, and writing the picks. A review can hold thousands of
 *  files, so it works out only the files drawn (and the ones with picks); a merge has few, all worked out. */
function useSession(session: DiffSession) {
  const names = useNames(session);
  const merge = !!session.merge;
  const picks = usePicks(merge);
  const shown = (f: FileCompare) => shownOf(f, names, !merge);
  const known = (f: FileCompare) => peekShown(f, names);
  // a file whose texts turn out the same (JSON spacing in a merge) has nothing to show; it's still settled on Accept
  const files = merge
    ? session.files.filter((f) => shown(f).file.chunks.length > 0)
    : session.files.filter((f) => f.binary || f.a !== f.b);
  const diffs = merge ? files.map((f) => shown(f).file) : [];
  const touched = (f: FileCompare) => picks.touched(f.path, () => shown(f).file);
  const tally: Tally = {
    open: picks.open(diffs),
    files: merge ? 0 : files.filter(touched).length,
    made: picks.made(),
    everything: picks.everything(diffs),
  };
  useEffect(() => useDiff.setState({ pending: tally.made }), [tally.made]);
  const sides: Sides = { a: session.a, b: session.b };

  /** write the picks: a merge settles every file (the ones with nothing to pick too); a review's Accept with nothing
   *  taken back writes nothing */
  const accept = async () => {
    const which = merge ? session.files : files.filter(touched);
    if (!merge && !which.length) return;
    await session.apply(
      which.map((f) => {
        const d = shown(f).file;
        return outcomeOf(d, f.b, picks.effective(d));
      }),
    );
  };
  return { files, shown, known, picks, tally, sides, accept };
}

/** Ctrl+S in the view saves with the commit box's message (not the sidebar's default one). */
/** Without a commit box (a merge) it does nothing: the page's Ctrl+S would reopen the merge. */
function saveKey(e: React.KeyboardEvent) {
  if (!(e.ctrlKey || e.metaKey) || e.key.toLowerCase() !== "s") return;
  e.preventDefault();
  e.nativeEvent.stopPropagation();
  document.querySelector<HTMLFormElement>("#diff-commit")?.requestSubmit();
}

/** Every changed file: the tree on the left, the files one under the other on the right (each drawn only near the
 *  screen). */
function Session({ session }: { session: DiffSession }) {
  const { files, shown, known, picks, tally, sides, accept } = useSession(session);
  const paths = files.map((f) => f.path);
  const pane = useRef<HTMLElement>(null);
  const heights = useRef(new Map<string, number>()).current;
  const [current, jump] = useCurrentFile(pane, paths, session.focus);
  const tree = files.length > 1 || !!session.save || !!session.history;
  const body = useRef<HTMLDivElement>(null);
  const hidden = useCardReveal(body, !!session.history && !session.history.loading);
  // counts only for files already worked out (all of a merge; a review's once drawn)
  const items: TreeItem[] = files.map((f) => {
    const s = known(f);
    return {
      path: f.path,
      status: statusOf(f),
      binary: !!f.binary,
      counts: s && { removed: s.removed, added: s.added },
    };
  });

  return (
    <div
      className="flex min-h-0 flex-1 flex-col"
      style={{ "--a": sides.a.color, "--b": sides.b.color } as CSSProperties}
      onKeyDown={saveKey}
    >
      <SessionHeader
        session={session}
        sides={sides}
        tally={tally}
        onPickAll={picks.pickAll}
        accept={accept}
      />
      <div
        ref={body}
        className={cn(
          "grid min-h-0 flex-1",
          tree && "md:grid-cols-[minmax(200px,280px)_minmax(0,1fr)]",
          hidden && "opacity-0",
        )}
      >
        {tree && (
          <aside className="hidden min-h-0 flex-col border-r border-ink-line/60 pt-3 md:flex">
            {session.history ? (
              <CommitColumn pane={session.history} />
            ) : (
              <FileTree shown={items} current={current} onOpen={jump} />
            )}
            {session.save && <CommitBox save={session.save} accept={accept} />}
          </aside>
        )}
        <section
          ref={pane}
          id="diff-pane"
          tabIndex={-1}
          style={{ outline: "none" }}
          className="relative min-h-0 overflow-y-auto px-4 pb-16 outline-hidden"
        >
          <ColumnHeads sides={sides} />
          {session.history?.loading ? null : !files.length ? (
            <p className="py-24 text-center font-sans text-lg font-light text-bone">
              {emptyNote(session)}
            </p>
          ) : (
            files.map((f) => (
              <FileSlot
                key={f.path}
                file={f}
                pane={pane}
                heights={heights}
                render={(f) => (
                  <FileBox
                    shown={shown(f)}
                    sides={sides}
                    pick={session.readOnly ? null : filePicks(picks, shown(f).file)}
                  />
                )}
              />
            ))
          )}
        </section>
      </div>
    </div>
  );
}

/** A file's picks, for its box. */
const filePicks = (picks: SessionPicks, file: FileDiff): FilePicks => ({
  picks: picks.effective(file),
  onPick: (c, p) => picks.setPick(file.path, c, p),
  onPickAll: (side) => picks.pickFile(file.path, side),
  whole: picks.wholeOf(file),
});

const sectionOf = (pane: HTMLElement | null, path: string) =>
  pane?.querySelector<HTMLElement>(`[data-path="${CSS.escape(path)}"]`);

/** The file at the top of the pane (for the tree), and jumping to a file. Opens at `focus`. */
function useCurrentFile(
  pane: RefObject<HTMLElement | null>,
  paths: string[],
  focus: string | undefined,
) {
  const [current, setCurrent] = useState(() => focus ?? paths[0] ?? "");
  useEffect(() => {
    if (focus) sectionOf(pane.current, focus)?.scrollIntoView({ block: "start" });
  }, [pane, focus]);
  useEffect(() => {
    const root = pane.current;
    if (!root) return;
    let frame = 0;
    // the current file: the last one whose top has scrolled up near the top (at the very bottom: the last file).
    // Files are in order, so a binary search finds it among thousands.
    const update = () => {
      frame = 0;
      const top = root.getBoundingClientRect().top + 96;
      const slots = root.querySelectorAll<HTMLElement>("[data-path]");
      if (!slots.length) return;
      let lo = 0,
        hi = slots.length - 1;
      while (lo < hi) {
        const mid = (lo + hi + 1) >> 1;
        if (slots[mid].getBoundingClientRect().top <= top) lo = mid;
        else hi = mid - 1;
      }
      const atEnd =
        root.scrollTop > 0 && root.scrollTop + root.clientHeight >= root.scrollHeight - 4;
      const at = slots[atEnd ? slots.length - 1 : lo].dataset.path;
      if (at) setCurrent(at);
    };
    const onScroll = () => {
      frame ||= requestAnimationFrame(update);
    };
    root.addEventListener("scroll", onScroll, { passive: true });
    return () => {
      root.removeEventListener("scroll", onScroll);
      cancelAnimationFrame(frame);
    };
  }, [pane]);
  // files drawn on arrival change height: land, then land again once they have
  const jump = (path: string) => {
    setCurrent(path);
    sectionOf(pane.current, path)?.scrollIntoView({ block: "start" });
    setTimeout(() => sectionOf(pane.current, path)?.scrollIntoView({ block: "start" }), 200);
  };
  return [current, jump] as const;
}

/** One line: the title, the side for everything, what Accept will do, Accept, close (asking first while picks are
 *  pending). */
function SessionHeader({
  session,
  sides,
  tally,
  onPickAll,
  accept,
}: {
  session: DiffSession;
  sides: Sides;
  tally: Tally;
  onPickAll: (side: "a" | "b") => void;
  accept: () => Promise<void>;
}) {
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState("");
  const { open, files } = tally;
  const run = async () => {
    setBusy(true);
    setErr("");
    try {
      await accept();
      closeDiff();
    } catch (e) {
      setErr(errorMessage(e));
      setBusy(false);
    }
  };
  const can = !busy && open === 0 && (session.merge || files > 0);
  return (
    <header className="flex min-h-12 shrink-0 flex-wrap items-center gap-x-3 gap-y-1 border-b border-ink-line/60 py-2 pr-2 pl-5">
      <Dialog.Title className="font-sans text-base text-paper">{session.title}</Dialog.Title>
      {session.intro && (
        <Dialog.Description
          className="min-w-0 flex-1 truncate text-sm text-taupe"
          title={session.intro}
        >
          {session.intro}
        </Dialog.Description>
      )}
      <span className="ml-auto flex items-center gap-3">
        {err && <span className="text-sm text-coral">{err}</span>}
        {session.history && <ModeTabs pane={session.history} />}
        {!session.readOnly && (
          <>
            <PickStatus merge={!!session.merge} tally={tally} back={sides.a.label} />
            {/* one file (a history): its own bar has the sides */}
            {!session.history && (
              <SideTabs
                sides={sides}
                label="Everything"
                value={tally.everything}
                onPick={onPickAll}
              />
            )}
            <Button size="sm" variant="primary" disabled={!can} onClick={run}>
              {busy ? "Working…" : session.verb}
            </Button>
          </>
        )}
        <CloseButton made={tally.made} />
      </span>
    </header>
  );
}

const MODES: { value: HistoryMode; label: string }[] = [
  { value: "changed", label: "What it changed" },
  { value: "now", label: "Compared with now" },
];

const emptyNote = (s: DiffSession) =>
  !s.history
    ? "No changes."
    : s.history.mode === "now"
      ? "The same as now."
      : "The text didn't change (only moved or renamed).";

/** While a file's history is looked for (and the wait is long enough to show): a title card over the view, as when a
 *  scene opens, its title the date of the commit the search is at, rolling back through them at most one day every
 *  REEL_STEP ms. It goes as the history comes in (see fileHistory.ts). */
const REEL_STEP = 160;
function HistoryCard() {
  const card = useHistoryWait((s) => s.card);
  const at = useEvery(
    useHistoryWait((s) => s.at),
    REEL_STEP,
  );
  // going: it keeps the date it had (the reel may still be catching up)
  const title = useRef("…");
  if (card === "in" && at !== null) title.current = dayOf(at);
  if (!card) return null;
  return (
    // under the header
    <div className="pointer-events-none absolute inset-x-0 top-12 bottom-0">
      <TitleCard
        roll
        top="File history"
        title={title.current}
        line="Going back through the commits"
        out={card === "out"}
      />
    </div>
  );
}

/** The history (`ready`) is hidden while the card is up. As the card goes up and out, the commits fall into place
 *  (Cascade) and the diff rises in after the card (Rise, as far as the card goes: .bx-title.bx-out), ending with the
 *  cascade. True while hidden. */
const CARD_RISE = 24;
function useCardReveal(body: RefObject<HTMLDivElement | null>, ready: boolean) {
  const card = useHistoryWait((s) => s.card);
  useLayoutEffect(() => {
    const el = body.current;
    if (!ready || card !== "out" || !el) return;
    const took = cascade(el.querySelectorAll("aside li"));
    rise(el.querySelectorAll("#diff-pane"), 0, {
      by: CARD_RISE,
      duration: Math.max(CARD_OUT, took),
    });
  }, [ready, card, body]);
  return ready && card === "in";
}

const dayOf = (ms: number) => {
  const d = new Date(ms);
  return d.toLocaleDateString(undefined, {
    day: "numeric",
    month: "short",
    year: d.getFullYear() === new Date().getFullYear() ? undefined : "numeric",
  });
};

/** `value`, taking a new one at most every `ms` (the newest when the time comes). */
function useEvery<T>(value: T, ms: number) {
  const [shown, setShown] = useState(value);
  const last = useRef(0);
  useEffect(() => {
    const t = setTimeout(
      () => {
        last.current = Date.now();
        setShown(value);
      },
      Math.max(0, last.current + ms - Date.now()),
    );
    return () => clearTimeout(t);
  }, [value, ms]);
  return shown;
}

/** A file's history: what the commit changed, or its version against the file now. */
function ModeTabs({ pane }: { pane: HistoryPane }) {
  const armed = useDiff((s) => s.armedFor === pane.mode);
  const pending = useDiff((s) => s.pending);
  return (
    <>
      {armed && (
        <span className="text-sm text-butter">Switch again to drop {plural(pending, "pick")}</span>
      )}
      <Segmented<HistoryMode>
        value={pane.mode}
        label="Show"
        className="shrink-0 flex-nowrap p-0.5 text-sm"
        options={MODES}
        onChange={(m) => requestGo(pane.mode, () => pane.go(pane.at, m))}
      />
    </>
  );
}

/** A file's history: the commits that changed it, newest first; the one shown is marked. */
function CommitColumn({ pane }: { pane: HistoryPane }) {
  const colorOf = useAuthorColors();
  const armedFor = useDiff((s) => s.armedFor);
  const pending = useDiff((s) => s.pending);
  return (
    <div className="min-h-0 flex-1 overflow-y-auto pr-2 pb-2 pl-3">
      <ul className="relative border-l-2 border-bone/40">
        {pane.versions.map(({ commit: c }) => (
          <CommitRow
            key={c.oid}
            c={c}
            color={colorOf(c.author)}
            active={c.oid === pane.at}
            marker="file-history-commit"
            note={armedFor === c.oid ? `Click again to drop ${plural(pending, "pick")}` : undefined}
            onPick={(oid) => oid !== pane.at && requestGo(oid, () => pane.go(oid, pane.mode))}
          />
        ))}
      </ul>
    </div>
  );
}

/** How many clashes are left (a merge), or in how many files Accept takes changes back (a review). */
function PickStatus({ merge, tally, back }: { merge: boolean; tally: Tally; back: string }) {
  if (tally.open > 0)
    return (
      <span className="text-sm text-butter">
        {tally.open} {tally.open === 1 ? "clash" : "clashes"} left to pick
      </span>
    );
  if (merge || !tally.files) return null;
  return (
    <span className="text-sm text-taupe">
      Changes in {plural(tally.files, "file")} go back to “{back}”
    </span>
  );
}

/** Close; while picks are pending, the first click asks to drop them. */
function CloseButton({ made }: { made: number }) {
  const armed = useDiff((s) => s.armed);
  if (armed)
    return (
      <Button size="sm" variant="danger" className="text-coral" onClick={requestClose}>
        Drop {plural(made, "pick")}?
      </Button>
    );
  return <IconButton icon={X} label="Close (Esc)" tooltipSide="bottom" onClick={requestClose} />;
}

/** Over the two halves, staying at the top: side a | side b. */
function ColumnHeads({ sides }: { sides: Sides }) {
  return (
    <div className="sticky top-0 z-10 -mx-4 grid h-10 grid-cols-2 border-b border-ink-line bg-ink px-4">
      {(["a", "b"] as const).map((s) => (
        <span key={s} className={cn("flex min-w-0 items-center gap-2 px-3", s === "b" && "pl-4")}>
          <span
            aria-hidden
            className="h-2.5 w-2.5 shrink-0 rounded-full"
            style={{ background: sides[s].color }}
          />
          <span className="truncate font-talk text-sm text-paper">{sides[s].label}</span>
        </span>
      ))}
    </div>
  );
}
