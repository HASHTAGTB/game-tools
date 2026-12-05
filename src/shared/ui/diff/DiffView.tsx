import { Dialog } from "@base-ui/react/dialog";
import {
  Check,
  ChevronsDownUp,
  ChevronsLeft,
  ChevronsRight,
  ChevronsUpDown,
  Combine,
  History,
  X,
  type LucideIcon,
} from "lucide-react";
import {
  useEffect,
  useMemo,
  useRef,
  useState,
  type CSSProperties,
  type ReactNode,
  type RefObject,
} from "react";
import {
  compareFile,
  indexNames,
  pickOf,
  type Chunk,
  type FileDiff,
  type Names,
  type Pick,
} from "@/shared/lib/diff/files";
import { diffSeq, likeness, wordDiff, type Piece } from "@/shared/lib/diff/seq";
import { cn } from "@game-tools/ui/cn";
import { errorMessage, plural } from "@/shared/lib/utils";
import { readText, TOOLS_DIR, walkFiles } from "@/shared/lib/workspace";
import { Button } from "@game-tools/ui/button";
import { Rule } from "@game-tools/ui/heading";
import { IconButton } from "@game-tools/ui/icon-button";
import { MenuItem, MenuRule } from "@game-tools/ui/menu";
import { bloomCls } from "@game-tools/ui/motion";
import { useMorph } from "@game-tools/ui/use-morph";
import { closeDiff, useDiff, type DiffSession, type Outcome, type SideInfo } from "./store";

/** The Changes view (see ./store.ts): every changed file in one scrolling pane (the list on the left jumps to one),
 *  each change a row with side a | side b. Clicking a side uses it. The column heads
 *  pick a side for everything; a file's heading for that file. */
export function DiffView() {
  const session = useDiff((s) => s.session);
  return (
    <Dialog.Root
      open={!!session}
      onOpenChange={(open) => {
        if (!open) closeDiff();
      }}
    >
      <Dialog.Portal>
        <Dialog.Backdrop className="fixed inset-0 z-50 bg-black/55 transition-opacity duration-200 data-starting-style:opacity-0 data-ending-style:opacity-0" />
        {/* the page's :focus-visible outline isn't in a layer, so only an inline style turns it off for these two */}
        <Dialog.Popup
          initialFocus={() => document.querySelector("#diff-pane")}
          style={{ outline: "none" }}
          className={cn(
            "fixed inset-0 z-50 flex flex-col overflow-hidden bg-ink font-talk text-base text-paper outline-hidden sm:inset-4 sm:rounded-lg sm:border sm:border-ink-line sm:shadow-panel lg:inset-8",
            bloomCls,
          )}
        >
          {session && <Session key={sessionKey(session)} session={session} />}
        </Dialog.Popup>
      </Dialog.Portal>
    </Dialog.Root>
  );
}

const sessionKey = (s: DiffSession) => s.title + s.files.map((f) => f.path).join("|");
type Picks = Map<string, Map<string, Pick>>;

function useNames(session: DiffSession) {
  const [extra, setExtra] = useState<Names>(() => new Map());
  useEffect(() => {
    let live = true;
    // names of characters, threads, … from every tool file, so ids show as names even in files not compared here
    walkFiles(TOOLS_DIR)
      .then((ps) =>
        Promise.all(
          ps.filter((p) => p.endsWith(".json")).map((p) => readText(p).catch(() => null)),
        ),
      )
      .then((ts) => {
        if (live)
          setExtra(
            indexNames(
              ts.map((t) => {
                try {
                  return t && JSON.parse(t);
                } catch {
                  return null;
                }
              }),
            ),
          );
      })
      .catch(() => {});
    return () => {
      live = false;
    };
  }, []);
  return useMemo(() => {
    const docs = session.files
      .flatMap((f) => [f.o, f.a, f.b])
      .filter((t) => typeof t === "string" && t.trimStart().startsWith("{"));
    return indexNames(
      docs.map((t) => {
        try {
          return JSON.parse(t!);
        } catch {
          return null;
        }
      }),
      new Map(extra),
    );
  }, [session, extra]);
}

type Sides = { a: SideInfo; b: SideInfo };

/** The side picked for each change, file by file. */
function usePicks(diffs: FileDiff[]) {
  const [picks, setPicks] = useState<Picks>(() => new Map());
  const pickFor = (path: string) => picks.get(path) ?? new Map<string, Pick>();
  const setPick = (path: string, chunk: string, pick: Pick) =>
    setPicks((all) => new Map(all).set(path, new Map(pickFor(path)).set(chunk, pick)));
  const pickAll = (side: "a" | "b", only?: FileDiff) =>
    setPicks((all) => {
      const next = new Map(all);
      for (const d of only ? [only] : diffs)
        next.set(d.path, new Map(d.chunks.map((c) => [c.id, side])));
      return next;
    });
  /** a file's changes still to pick, and the ones not on side b */
  const stats = (d: FileDiff) => {
    const p = pickFor(d.path);
    const resolved = d.chunks.map((c) => pickOf(p, c));
    return {
      open: resolved.filter((r) => r === undefined).length,
      moved: resolved.filter((r) => r !== "b").length,
    };
  };
  /** every change (of one file, or of all) uses `side` */
  const allOn = (side: "a" | "b", only?: FileDiff) =>
    (only ? [only] : diffs).every((d) => {
      const p = pickFor(d.path);
      return d.chunks.every((c) => pickOf(p, c) === side);
    });
  return { pickFor, setPick, pickAll, stats, allOn };
}

type SessionPicks = ReturnType<typeof usePicks>;

/** Which side a whole file ends up as. */
function wholeOf(resolved: Pick[]): Outcome["whole"] {
  if (!resolved.length || resolved.every((r) => r === "b")) return "b";
  return resolved.every((r) => r === "a") ? "a" : "mixed";
}

/** What applying writes: every file of a merge (the ones with nothing to pick too), in a review the changed ones. */
function outcomesOf(
  session: DiffSession,
  all: FileDiff[],
  diffs: FileDiff[],
  pickFor: SessionPicks["pickFor"],
): Outcome[] {
  const out = (session.merge ? all : diffs).map((d) => {
    const p = pickFor(d.path);
    const f = session.files.find((x) => x.path === d.path)!;
    const text = d.build(p);
    return {
      path: d.path,
      text,
      changed: text !== f.b,
      binary: d.kind === "binary",
      whole: wholeOf(d.chunks.map((c) => pickOf(p, c) ?? "a")),
    };
  });
  return session.merge ? out : out.filter((o) => o.changed);
}

/** The apply button's label: in a review, how many changes go back. */
function applyLabelOf(session: DiffSession, count: number) {
  if (!session.apply) return "";
  if (session.merge || !count) return session.apply.verb;
  return `${session.apply.verb} ${plural(count, "change")}`;
}

/** Every changed file, one under the other, in the scrolling pane. */
function Session({ session }: { session: DiffSession }) {
  const names = useNames(session);
  const all = useMemo(() => session.files.map((f) => compareFile(f, names)), [session, names]);
  // files that only differ in how they're written (JSON spacing) have nothing to pick: not listed
  const diffs = useMemo(() => all.filter((d) => d.chunks.length > 0), [all]);
  const paths = useMemo(() => diffs.map((d) => d.path), [diffs]);
  const sides = { a: session.a, b: session.b };
  const picks = usePicks(diffs);
  const pane = useRef<HTMLElement>(null);
  const [current, jump] = useCurrentFile(pane, paths, session.focus);

  return (
    <>
      <SessionHeader session={session} all={all} diffs={diffs} picks={picks} />
      {diffs.length > 0 ? (
        <div
          className={cn(
            "grid min-h-0 flex-1",
            diffs.length > 1
              ? "grid-rows-[auto_minmax(0,1fr)] md:grid-cols-[minmax(180px,240px)_minmax(0,1fr)] md:grid-rows-1"
              : "grid-cols-1",
          )}
        >
          {diffs.length > 1 && (
            <FileList
              diffs={diffs}
              current={current}
              merge={!!session.merge}
              stats={picks.stats}
              onOpen={jump}
            />
          )}
          <section
            ref={pane}
            id="diff-pane"
            tabIndex={-1}
            style={{ outline: "none" }}
            className="min-h-0 overflow-y-auto px-4 pb-10 outline-hidden sm:px-6"
          >
            <ColumnHeads
              sides={sides}
              allOn={(side) => picks.allOn(side)}
              onPickAll={(side) => picks.pickAll(side)}
            />
            {diffs.map((file) => (
              <FileSection
                key={file.path}
                file={file}
                sides={sides}
                stats={picks.stats(file)}
                allOn={(side) => picks.allOn(side, file)}
                picks={picks.pickFor(file.path)}
                onPick={(c, p) => picks.setPick(file.path, c, p)}
                onPickAll={(side) => picks.pickAll(side, file)}
              />
            ))}
          </section>
        </div>
      ) : (
        <div className="grid flex-1 place-items-center px-8 text-center">
          <p className="font-sans text-xl font-light text-bone">No changes.</p>
        </div>
      )}
    </>
  );
}

const sectionOf = (pane: HTMLElement | null, path: string) =>
  pane?.querySelector<HTMLElement>(`[data-path="${CSS.escape(path)}"]`);

/** The file at the top of the pane (for the file list), and jumping to a file. Opens at `focus`. */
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
    // the current file: the last one whose heading has scrolled up near the top (at the very bottom: the last file)
    const update = () => {
      frame = 0;
      const top = root.getBoundingClientRect().top + 96;
      const atEnd = root.scrollTop + root.clientHeight >= root.scrollHeight - 4;
      let at = paths[0];
      for (const p of paths) {
        const el = sectionOf(root, p);
        if (el && el.getBoundingClientRect().top <= top) at = p;
      }
      if (atEnd && root.scrollTop > 0) at = paths[paths.length - 1];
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
  }, [pane, paths]);
  const jump = (path: string) => {
    setCurrent(path);
    sectionOf(pane.current, path)?.scrollIntoView({
      behavior: "smooth",
      block: "start",
    });
  };
  return [current, jump] as const;
}

/** The title, how many are left to pick, and the apply button. */
function SessionHeader({
  session,
  all,
  diffs,
  picks,
}: {
  session: DiffSession;
  all: FileDiff[];
  diffs: FileDiff[];
  picks: SessionPicks;
}) {
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState("");
  const open = diffs.reduce((n, d) => n + picks.stats(d).open, 0);
  /** In a review: changes going back to side a. In a merge: every change. */
  const count = session.merge
    ? diffs.reduce((n, d) => n + d.chunks.length, 0)
    : diffs.reduce((n, d) => n + picks.stats(d).moved, 0);

  const apply = async () => {
    if (!session.apply || busy) return;
    setBusy(true);
    setErr("");
    try {
      await session.apply.run(outcomesOf(session, all, diffs, picks.pickFor));
      closeDiff();
    } catch (e) {
      setErr(errorMessage(e));
      setBusy(false);
    }
  };
  const canApply = !busy && open === 0 && (session.merge || count > 0);
  const showApply = session.apply && (diffs.length > 0 || session.merge);

  return (
    <header className="flex shrink-0 flex-wrap items-center gap-x-4 gap-y-2 border-b border-ink-line/60 px-4 py-3 sm:px-6">
      <div className="min-w-0 flex-[1_1_20rem]">
        <Dialog.Title className="font-sans text-lg text-paper">{session.title}</Dialog.Title>
        <Rule color={session.merge ? CLASH : session.b.color} short />
        {session.intro && (
          <Dialog.Description className="mt-1.5 max-w-3xl text-sm text-bone">
            {session.intro}
          </Dialog.Description>
        )}
      </div>
      <span className="ml-auto flex items-center gap-3">
        {open > 0 && <span className="text-sm text-butter">{clashes(open)} left to pick</span>}
        {showApply && (
          <Button size="sm" variant="primary" disabled={!canApply} onClick={apply}>
            {busy ? "Working…" : applyLabelOf(session, count)}
          </Button>
        )}
        <Dialog.Close render={<IconButton icon={X} label="Close (Esc)" tooltipSide="bottom" />} />
      </span>
      {err && <p className="basis-full text-sm text-coral">{err}</p>}
    </header>
  );
}

/** Needs a pick: a clash nobody picked yet. Coral only ever means the old side. */
const CLASH = "var(--color-butter)";

/** What the file list and a file's heading say about a file. */
function fileNote(d: FileDiff, s: { open: number; moved: number }, merge: boolean): ReactNode {
  const n = plural(d.chunks.length, "change");
  if (s.open) return <span className="text-butter">{clashes(s.open)} to pick</span>;
  if (merge) return `${n}, all picked`;
  if (s.moved) return `${s.moved} of ${n} undone`;
  return `${STATUS[d.status]} · ${n}`;
}

/** The changed files, when there are several: jumps to one; the one in view is marked. */
function FileList({
  diffs,
  current,
  merge,
  stats,
  onOpen,
}: {
  diffs: FileDiff[];
  current: string;
  merge: boolean;
  stats: SessionPicks["stats"];
  onOpen: (path: string) => void;
}) {
  return (
    <nav
      aria-label="Changed files"
      className="max-h-40 overflow-y-auto border-b border-ink-line/60 px-4 py-4 md:max-h-none md:border-r md:border-b-0 md:pr-3 md:pl-5"
    >
      <MenuRule>
        {diffs.map((d) => (
          <MenuItem
            key={d.path}
            size="base"
            layoutId="diff-file"
            active={d.path === current}
            onClick={() => onOpen(d.path)}
            label={d.title}
            sub={fileNote(d, stats(d), merge)}
            title={`${d.place} · ${d.path}`}
          />
        ))}
      </MenuRule>
    </nav>
  );
}

const clashes = (n: number) => `${n} clash${n === 1 ? "" : "es"}`;
const STATUS = {
  added: "new",
  deleted: "deleted",
  changed: "changed",
} as const;

/** The columns: side a | side b, a thin rule between (stacked on narrow screens). */
const COLS = "grid divide-ink-line/50 max-md:divide-y md:grid-cols-2 md:divide-x";

/** A labelled action button: always visible, outlined; tinted with `color` (a side's) while it's in use. */
function ActionButton({
  small,
  color,
  icon: Icon,
  pressed,
  title,
  onClick,
  className,
  children,
}: {
  /** for a change's head: a size down */
  small?: boolean;
  color?: string;
  icon?: LucideIcon;
  pressed?: boolean;
  title?: string;
  onClick: () => void;
  className?: string;
  children: ReactNode;
}) {
  return (
    <button
      type="button"
      onClick={onClick}
      aria-pressed={pressed}
      title={title}
      style={{ "--side": color ?? "var(--color-caramel)" } as CSSProperties}
      className={cn(
        "inline-flex shrink-0 items-center gap-1.5 rounded-md border font-sans transition-[color,background-color,border-color,scale] select-none active:scale-95",
        small ? "h-6 px-1.5 text-xs" : "h-7 px-2 text-sm",
        pressed
          ? "border-[color-mix(in_srgb,var(--side)_70%,transparent)] bg-[color-mix(in_srgb,var(--side)_18%,transparent)] text-paper"
          : "border-ink-line text-bone hover:border-bone/50 hover:bg-paper/5 hover:text-paper",
        className,
      )}
    >
      {Icon && <Icon className="h-3.5 w-3.5" strokeWidth={2.25} />}
      {children}
    </button>
  );
}

const Dot = ({ color, small }: { color: string; small?: boolean }) => (
  <span
    aria-hidden
    className={cn("shrink-0 rounded-full", small ? "h-2 w-2" : "h-2.5 w-2.5")}
    style={{ background: color }}
  />
);

/** The sides' names over the columns, staying at the top while scrolling, each with "use it for everything". */
function ColumnHeads({
  sides,
  allOn,
  onPickAll,
}: {
  sides: Sides;
  allOn: (side: "a" | "b") => boolean;
  onPickAll: (side: "a" | "b") => void;
}) {
  return (
    <div className="sticky top-0 z-10 grid grid-cols-2 gap-x-4 border-b border-ink-line bg-ink py-2 md:gap-x-0">
      {(["a", "b"] as const).map((s) => (
        <span
          key={s}
          className="flex min-w-0 items-center gap-2 font-sans text-sm text-bone md:px-4"
        >
          <Dot color={sides[s].color} />
          <span className="shrink-0 text-paper">{sides[s].label}</span>
          {sides[s].hint && (
            <span className="hidden truncate font-talk text-xs text-taupe xl:inline">
              {sides[s].hint}
            </span>
          )}
          <span className="flex-1" />
          <ActionButton
            color={sides[s].color}
            icon={s === "a" ? ChevronsLeft : ChevronsRight}
            pressed={allOn(s)}
            title={`Every change in every file: ${sides[s].label}`}
            onClick={() => onPickAll(s)}
          >
            Use all
          </ActionButton>
        </span>
      ))}
    </div>
  );
}

/** One file: its heading (with "whole file: a / b") and its changes in one box. */
function FileSection({
  file,
  sides,
  stats,
  allOn,
  picks,
  onPick,
  onPickAll,
}: {
  file: FileDiff;
  sides: Sides;
  stats: { open: number; moved: number };
  allOn: (side: "a" | "b") => boolean;
  picks: Map<string, Pick>;
  onPick: (chunk: string, pick: Pick) => void;
  onPickAll: (side: "a" | "b") => void;
}) {
  return (
    <section data-path={file.path} className="scroll-mt-14">
      <div className="flex flex-wrap items-center gap-x-3 gap-y-1.5 pt-7 pb-3">
        <h2 className="font-sans text-lg text-paper">{file.title}</h2>
        <span className="min-w-0 truncate text-sm text-taupe" title={file.path}>
          {file.place} · {fileNote(file, stats, file.merge)}
        </span>
        <span className="flex-1" />
        {file.chunks.length > 1 && (
          <span className="flex items-center gap-1.5">
            <span className="mr-0.5 text-sm text-taupe">Whole file:</span>
            {(["a", "b"] as const).map((s) => (
              <ActionButton
                key={s}
                color={sides[s].color}
                pressed={allOn(s)}
                title={`Every change in this file: ${sides[s].label}`}
                onClick={() => onPickAll(s)}
              >
                <Dot color={sides[s].color} small />
                {sides[s].label}
              </ActionButton>
            ))}
          </span>
        )}
      </div>
      <div className="divide-y divide-ink-line/60 overflow-hidden rounded-lg border border-ink-line/80">
        {file.parts.map((p, i) =>
          "same" in p ? (
            <Unchanged key={i} lines={p.same} first={i === 0} last={i === file.parts.length - 1} />
          ) : (
            <ChunkRow
              key={p.chunk.id}
              chunk={p.chunk}
              sides={sides}
              binary={file.kind === "binary"}
              pick={pickOf(picks, p.chunk)}
              onPick={(pick) => onPick(p.chunk.id, pick)}
            />
          ),
        )}
      </div>
    </section>
  );
}

const CONTEXT = 3;

/** Lines both sides have, around the changes, on both sides: a few shown, the rest folded away. The bar where they
 *  fold shows them; once shown, the same bar folds them again. */
function Unchanged({ lines, first, last }: { lines: string[]; first: boolean; last: boolean }) {
  const [open, setOpen] = useState(false);
  const ref = useRef<HTMLDivElement>(null);
  useMorph(ref, open);
  const head = first ? 0 : CONTEXT,
    tail = last ? 0 : CONTEXT;
  const middle = lines.length - head - tail;
  const pre = "whitespace-pre-wrap break-words px-4 py-1 font-talk text-sm leading-6 text-taupe";
  const shown = (ls: string[]) => (
    <div className={COLS}>
      <pre className={pre}>{ls.join("\n")}</pre>
      <pre className={cn(pre, "hidden md:block")}>{ls.join("\n")}</pre>
    </div>
  );
  if (middle <= 1) return shown(lines);
  return (
    <div ref={ref} className="overflow-hidden">
      {head > 0 && shown(lines.slice(0, head))}
      <button
        type="button"
        aria-expanded={open}
        onClick={() => setOpen((v) => !v)}
        className="group/fold flex w-full items-center gap-2 border-y border-ink-line/40 bg-ink-2/50 px-4 py-1.5 text-left font-sans text-sm text-bone transition-colors first:border-t-0 last:border-b-0 hover:bg-paper/6 hover:text-paper"
      >
        {open ? (
          <ChevronsDownUp className="h-4 w-4 text-taupe group-hover/fold:text-paper" />
        ) : (
          <ChevronsUpDown className="h-4 w-4 text-taupe group-hover/fold:text-paper" />
        )}
        {open ? "Hide" : "Show"} {plural(middle, "unchanged line")}
      </button>
      {open ? shown(lines.slice(head)) : tail > 0 && shown(lines.slice(lines.length - tail))}
    </div>
  );
}

/** Where a change is, for its row's head. */
function whereOf(chunk: Chunk, binary: boolean) {
  if (chunk.where) return chunk.where;
  if (chunk.kind !== "file") return `Line ${chunk.line?.b ?? 1}`;
  return binary ? "The whole file (an image or other file)" : "The whole file";
}

/** What a side without the change says. */
const EMPTY: Partial<Record<Chunk["kind"], string>> = {
  file: "No file",
  order: "",
};

/** Who changed it, with a base: one side (taken), or both (pick one). */
function ChunkTag({ auto, sides }: { auto: Chunk["auto"]; sides: Sides }) {
  if (auto === undefined) return null;
  if (auto === null)
    return <span className="text-butter">Changed on both sides: pick which to keep</span>;
  return <span>Changed only in {sides[auto].label.toLowerCase()}</span>;
}

/** One side's lines, when it has some (only empty ones: how many). */
function SideLines({
  lines,
  marked,
}: {
  lines: string[];
  marked: Parameters<typeof Lines>[0]["lines"];
}) {
  if (lines.some((l) => l.trim())) return <Lines lines={marked} />;
  return <span className="text-sm italic text-taupe">{plural(lines.length, "empty line")}</span>;
}

/** One change: a head (where it is, who changed it, keep both / how it was), then side a | side b. */
function ChunkRow({
  chunk,
  sides,
  pick,
  binary,
  onPick,
}: {
  chunk: Chunk;
  sides: Sides;
  pick: Pick | undefined;
  binary: boolean;
  onPick: (p: Pick) => void;
}) {
  const marks = useMemo(() => markLines(chunk.a, chunk.b), [chunk]);
  const [showOld, setShowOld] = useState(false);
  const where = whereOf(chunk, binary);
  const open = pick === undefined;
  return (
    <div className={cn(open && "bg-butter/5 ring-1 ring-butter/60 ring-inset")}>
      <div className="flex min-h-10 flex-wrap items-center gap-x-3 gap-y-1 px-4 py-1.5 text-xs text-taupe">
        <span className="min-w-0 flex-1 truncate" title={where}>
          {where}
        </span>
        <ChunkTag auto={chunk.auto} sides={sides} />
        {chunk.o && chunk.o.length > 0 && (
          <ActionButton
            small
            icon={History}
            pressed={showOld}
            title="How it was before either side changed it"
            onClick={() => setShowOld((v) => !v)}
          >
            {showOld ? "Hide how it was" : "How it was"}
          </ActionButton>
        )}
        {chunk.canBoth && (
          <ActionButton
            small
            icon={Combine}
            pressed={pick === "both"}
            title="Keep the lines of both sides, one after the other"
            onClick={() => onPick("both")}
          >
            Keep both
          </ActionButton>
        )}
      </div>
      {showOld && chunk.o && (
        <pre className="mx-4 mb-3 whitespace-pre-wrap break-words rounded-md border border-dashed border-ink-line px-3 py-2 font-talk text-sm text-taupe">
          {chunk.o.join("\n") || "(nothing)"}
        </pre>
      )}
      <div className={cn("border-t border-ink-line/40", COLS)}>
        {(["a", "b"] as const).map((s) => (
          <SideCell
            key={s}
            side={sides[s]}
            chosen={pick === s || pick === "both"}
            open={open}
            onClick={() => onPick(s)}
            empty={EMPTY[chunk.kind] ?? `Not in ${sides[s].label.toLowerCase()}`}
          >
            {chunk[s].length > 0 ? <SideLines lines={chunk[s]} marked={marks[s]} /> : null}
          </SideCell>
        ))}
      </div>
    </div>
  );
}

/** One side of a change: click to use it. In use: filled with the side's colour, "In use" on its first line;
 *  otherwise dimmed, saying "Use this" on hover (always while it's a clash nobody picked yet, then neither is dimmed). */
function SideCell({
  side,
  chosen,
  open,
  empty,
  onClick,
  children,
}: {
  side: SideInfo;
  chosen: boolean;
  open: boolean;
  empty: string;
  onClick: () => void;
  children: ReactNode;
}) {
  return (
    <button
      type="button"
      onClick={onClick}
      aria-pressed={chosen}
      title={chosen ? `In use: ${side.label}` : `Use ${side.label} for this change`}
      style={{ "--side": side.color } as CSSProperties}
      className={cn(
        "group/cell grid min-w-0 grid-cols-[minmax(0,1fr)_auto] content-start items-start gap-x-3 px-4 pt-2 pb-3 text-left transition-[background-color,opacity] duration-200 focus-visible:-outline-offset-2",
        chosen
          ? "bg-[color-mix(in_srgb,var(--side)_12%,transparent)]"
          : open
            ? "hover:bg-paper/5"
            : "opacity-55 hover:bg-paper/5 hover:opacity-100 focus-visible:opacity-100",
      )}
    >
      <span className="col-span-2 mb-1 flex items-center gap-1.5 font-sans text-xs text-bone md:hidden">
        <Dot color={side.color} small />
        {side.label}
      </span>
      {children ?? <span className="text-sm leading-6 italic text-taupe">{empty || " "}</span>}
      {chosen ? (
        <span className="flex h-6 items-center gap-1 font-sans text-xs text-paper">
          <Check className="h-3.5 w-3.5" strokeWidth={2.5} style={{ color: side.color }} />
          In use
        </span>
      ) : (
        <span
          className={cn(
            "flex h-6 items-center font-sans text-xs text-taupe transition-opacity group-hover/cell:text-paper",
            !open && "opacity-0 group-hover/cell:opacity-100 group-focus-visible/cell:opacity-100",
          )}
        >
          Use this
        </span>
      )}
    </button>
  );
}

type Marked = { pieces: Piece[]; changed: boolean }[];

/** Each side's lines, with what the other side doesn't have marked: words where a line was edited, the whole line
 *  where it's new. */
function markLines(a: string[], b: string[]): { a: Marked; b: Marked } {
  const out = { a: [] as Marked, b: [] as Marked };
  for (const r of diffSeq(a, b)) {
    const la = a.slice(r.a0, r.a1),
      lb = b.slice(r.b0, r.b1);
    if (r.same) {
      la.forEach((l) => {
        out.a.push({ pieces: [{ text: l, changed: false }], changed: false });
        out.b.push({ pieces: [{ text: l, changed: false }], changed: false });
      });
      continue;
    }
    const n = Math.max(la.length, lb.length);
    for (let i = 0; i < n; i++) {
      const x = la[i],
        y = lb[i];
      if (x !== undefined && y !== undefined && likeness(x, y) > 0.35) {
        const w = wordDiff(x, y);
        out.a.push({ pieces: w.a, changed: true });
        out.b.push({ pieces: w.b, changed: true });
        continue;
      }
      if (x !== undefined) out.a.push({ pieces: [{ text: x, changed: true }], changed: true });
      if (y !== undefined) out.b.push({ pieces: [{ text: y, changed: true }], changed: true });
    }
  }
  return out;
}

function Lines({ lines }: { lines: Marked }) {
  return (
    <span className="block whitespace-pre-wrap break-words font-talk text-base text-paper">
      {lines.map((l, i) => (
        <span key={i} className={cn("block min-h-[22px]", !l.changed && "text-bone/70")}>
          {l.pieces.map((p, j) =>
            p.changed ? (
              <mark
                key={j}
                className="rounded-[3px] bg-[color-mix(in_srgb,var(--side)_30%,transparent)] text-paper"
              >
                {p.text}
              </mark>
            ) : (
              <span key={j}>{p.text}</span>
            ),
          )}
        </span>
      ))}
    </span>
  );
}
