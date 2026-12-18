import { Check, ChevronDown, ChevronsDownUp, ChevronsUpDown, History } from "lucide-react";
import { useRef, useState, type ReactNode } from "react";
import type { Chunk, FileDiff, Pick } from "@/shared/lib/diff/files";
import { pickOf } from "@/shared/lib/diff/files";
import { plural } from "@/shared/lib/utils";
import { cn } from "@game-tools/ui/cn";
import { IconButton } from "@game-tools/ui/icon-button";
import { Segmented } from "@game-tools/ui/segmented";
import { useMorph } from "@game-tools/ui/use-morph";
import type { Block, Cell, LineRow } from "./rows";
import type { SideInfo } from "./store";

/** One file of the Changes view, GitHub's split view: a header (folder, name, +/− counts, the side for the whole
 *  file) over its rows, line numbers on both sides. Clicking a change's lines on one side uses that side for the
 *  change; the side not in use loses its colour. A merge's changes get a bar with Yours / Theirs / Both and "how it was". */

export type Sides = { a: SideInfo; b: SideInfo };
export type Shown = { file: FileDiff; blocks: Block[]; removed: number; added: number };

/** The side picked for each change of one file. */
export type FilePicks = {
  picks: Map<string, Pick>;
  onPick: (chunk: string, pick: Pick) => void;
  onPickAll: (side: "a" | "b") => void;
  /** the side every change of the file uses, if they all use one */
  whole: "a" | "b" | undefined;
};

/** Files with this many changed lines start folded shut, as GitHub does with big diffs. */
const BIG = 400;

/** The row grid: number | text | number | text. Every row uses it, so both halves line up. */
const GRID = "grid grid-cols-[3.25rem_minmax(0,1fr)_3.25rem_minmax(0,1fr)]";
const TEXT = "font-mono text-[13px] leading-5";

/** One file's changes. `pick` null: just looking (nothing can be picked, both sides keep their colour). */
export function FileBox({
  shown,
  sides,
  pick,
}: {
  shown: Shown;
  sides: Sides;
  pick: FilePicks | null;
}) {
  const { file, blocks, removed, added } = shown;
  const [shut, setShut] = useState(removed + added > BIG);
  const binary = file.kind === "binary";
  const slash = file.path.lastIndexOf("/");

  return (
    <section className="rounded-md border border-ink-line">
      <header className="sticky top-10 z-[5] flex h-11 items-center gap-2 rounded-t-md border-b border-ink-line bg-ink-2 pr-1.5 pl-1">
        <button
          type="button"
          aria-expanded={!shut}
          onClick={() => setShut((v) => !v)}
          title={shut ? "Show the changes" : "Fold the file shut"}
          className="flex min-w-0 items-center gap-1.5 rounded-md px-1.5 py-1 text-left font-talk text-sm hover:bg-paper/5"
        >
          <ChevronDown
            className={cn("h-4 w-4 shrink-0 text-taupe transition-transform", shut && "-rotate-90")}
          />
          <span className="truncate text-taupe">{file.path.slice(0, slash + 1)}</span>
          <span className="-ml-1.5 shrink-0 text-paper">{file.path.slice(slash + 1)}</span>
        </button>
        {file.status !== "changed" && (
          <span className="shrink-0 rounded-sm border border-ink-line px-1.5 font-sans text-xs leading-5 text-bone">
            {file.status === "added" ? "new" : "deleted"}
          </span>
        )}
        {!binary && <Counts removed={removed} added={added} />}
        <span className="flex-1" />
        {pick && (
          <SideTabs
            sides={sides}
            label="The whole file"
            value={pick.whole}
            onPick={pick.onPickAll}
          />
        )}
      </header>
      {!shut && (
        <div className="overflow-hidden rounded-b-md">
          {binary
            ? pick && <BinaryRow file={file} pick={pick} />
            : blocks.map((b) => (
                <BlockView
                  key={b.kind === "change" ? b.chunk.id : b.id}
                  b={b}
                  sides={sides}
                  pick={pick}
                />
              ))}
        </div>
      )}
    </section>
  );
}

function BlockView({ b, sides, pick }: { b: Block; sides: Sides; pick: FilePicks | null }) {
  if (b.kind === "change")
    return pick ? (
      <ChangeBlock chunk={b.chunk} rows={b.rows} sides={sides} pick={pick} />
    ) : (
      <Rows rows={b.rows} />
    );
  return b.kind === "fold" ? <Fold rows={b.rows} /> : <Rows rows={b.rows} />;
}

export function Counts({ removed, added }: { removed: number; added: number }) {
  return (
    <span className="flex shrink-0 gap-1.5 font-mono text-xs tabular-nums">
      {added > 0 && <span style={{ color: "var(--b)" }}>+{added}</span>}
      {removed > 0 && <span style={{ color: "var(--a)" }}>−{removed}</span>}
    </span>
  );
}

/** Side a | side b as tabs (each with its dot): for the whole file, or for everything. Mixed picks: neither is on. */
export function SideTabs({
  sides,
  value,
  label,
  onPick,
}: {
  sides: Sides;
  value: "a" | "b" | undefined;
  label: string;
  onPick: (side: "a" | "b") => void;
}) {
  return (
    <Segmented<"a" | "b" | "">
      value={value ?? ""}
      label={label}
      className="shrink-0 flex-nowrap p-0.5 text-sm"
      onChange={(v) => v && onPick(v)}
      options={(["a", "b"] as const).map((s) => ({
        value: s,
        title: `${label}: ${sides[s].label}`,
        label: (
          <span className="flex max-w-48 items-center gap-1.5">
            <span
              aria-hidden
              className="h-2 w-2 shrink-0 rounded-full"
              style={{ background: sides[s].color }}
            />
            <span className="truncate">{sides[s].label}</span>
          </span>
        ),
      }))}
    />
  );
}

/** How a side of a change looks: in use (its colour) or dimmed, under the pointer, and what clicking it does. */
type Look = { on: boolean; hover: boolean; onPick?: () => void };

/** One side of a row: the number, then the text. `look` (a change's lines): in use or dimmed, and clickable. */
function Half({ cell, side, look }: { cell: Cell; side: "a" | "b"; look?: Look }) {
  // not in use: no colour (a faint one under the pointer, as a hint that clicking uses it); the text stays readable
  const dim = !!look && !look.on;
  const strength = dim ? (look.hover ? 6 : 0) : 15;
  const tint = strength
    ? `color-mix(in srgb, var(--${side}) ${strength}%, transparent)`
    : undefined;
  const click = look?.onPick && {
    onClick: () => {
      // selecting text to copy it isn't a pick
      if (getSelection()?.isCollapsed !== false) look.onPick?.();
    },
  };
  const num = cn(
    TEXT,
    "select-none px-2 text-right text-xs text-taupe tabular-nums",
    side === "b" && "border-l border-ink-line",
    click && "cursor-pointer",
  );
  if (!cell)
    return (
      <>
        <span {...click} className={cn(num, "bg-ink-2/70")} />
        <span {...click} className={cn("bg-ink-2/70", click && "cursor-pointer")} />
      </>
    );
  const bg = cell.changed && tint ? { background: tint } : undefined;
  return (
    <>
      <span {...click} className={num} style={bg}>
        {cell.n}
      </span>
      <span
        {...click}
        className={cn(
          TEXT,
          "px-3 break-words whitespace-pre-wrap transition-colors",
          cell.changed ? "text-paper" : "text-bone/75",
          click && "cursor-pointer",
        )}
        style={bg}
      >
        {cell.pieces.map((p, i) =>
          p.changed && cell.pieces.length > 1 && !dim ? (
            <mark
              key={i}
              className="rounded-[2px] text-paper"
              style={{ background: `color-mix(in srgb, var(--${side}) 40%, transparent)` }}
            >
              {p.text}
            </mark>
          ) : (
            <span key={i}>{p.text}</span>
          ),
        )}
        {/* an empty line still needs its height */}
        {!cell.pieces.some((p) => p.text) && " "}
      </span>
    </>
  );
}

function Rows({ rows, looks }: { rows: LineRow[]; looks?: { a: Look; b: Look } }) {
  return rows.map((r, i) => (
    <div key={i} className={GRID}>
      <Half cell={r.a} side="a" look={looks?.a} />
      <Half cell={r.b} side="b" look={looks?.b} />
    </div>
  ));
}

/** Unchanged lines folded away: the bar shows them, and once shown folds them again. */
function Fold({ rows }: { rows: LineRow[] }) {
  const [open, setOpen] = useState(false);
  const ref = useRef<HTMLDivElement>(null);
  useMorph(ref, open);
  const Icon = open ? ChevronsDownUp : ChevronsUpDown;
  return (
    <div ref={ref} className="overflow-hidden">
      <button
        type="button"
        aria-expanded={open}
        onClick={() => setOpen((v) => !v)}
        className={cn(
          GRID,
          "w-full items-center border-y border-ink-line/50 bg-periwinkle/8 text-left font-talk text-xs text-taupe transition-colors hover:bg-periwinkle/15 hover:text-paper",
        )}
      >
        <span className="grid h-7 place-items-center">
          <Icon className="h-3.5 w-3.5" />
        </span>
        <span className="col-span-3 px-3">
          {open ? "Hide" : "Show"} {plural(rows.length, "unchanged line")}
        </span>
      </button>
      {open && <Rows rows={rows} />}
    </div>
  );
}

/** A change: its rows; clicking a side's lines uses that side (the side in use coloured, the other plain). A merge's
 *  changes get a bar with the sides and "how it was"; elsewhere two buttons appear for the keyboard. */
function ChangeBlock({
  chunk,
  rows,
  sides,
  pick: file,
}: {
  chunk: Chunk;
  rows: LineRow[];
  sides: Sides;
  pick: FilePicks;
}) {
  const pick = pickOf(file.picks, chunk);
  const onPick = (p: Pick) => file.onPick(chunk.id, p);
  const [hover, setHover] = useState<"a" | "b" | null>(null);
  const look = (s: "a" | "b"): Look => ({
    on: pick === undefined || pick === "both" || pick === s,
    hover: hover === s,
    onPick: pick === s ? undefined : () => onPick(s),
  });
  return (
    <div
      role="group"
      aria-label={chunk.where ?? `Change at line ${chunk.line?.b ?? 1}`}
      className={cn(pick === undefined && "ring-1 ring-butter/70 ring-inset")}
      onMouseMove={(e) => {
        const r = e.currentTarget.getBoundingClientRect();
        setHover(e.clientX < r.left + r.width / 2 ? "a" : "b");
      }}
      onMouseLeave={() => setHover(null)}
    >
      {chunk.auto !== undefined ? (
        <MergeBar chunk={chunk} pick={pick} sides={sides} onPick={onPick} />
      ) : (
        <>
          {chunk.where && <Where text={chunk.where} />}
          <KeyPick sides={sides} pick={pick} onPick={onPick} />
        </>
      )}
      <Rows rows={rows} looks={{ a: look("a"), b: look("b") }} />
    </div>
  );
}

/** For the keyboard (only shown while focused): the two sides of a change as buttons. */
function KeyPick({
  sides,
  pick,
  onPick,
}: {
  sides: Sides;
  pick: Pick | undefined;
  onPick: (p: Pick) => void;
}) {
  return (
    <div className="flex h-0 gap-2 overflow-hidden px-3 focus-within:h-auto focus-within:py-1">
      {(["a", "b"] as const).map((s) => (
        <button
          key={s}
          type="button"
          aria-pressed={pick === s}
          onClick={() => onPick(s)}
          className="rounded-sm px-1.5 font-talk text-xs text-bone"
        >
          Use {sides[s].label}
        </button>
      ))}
    </div>
  );
}

/** A change's place in the tools' JSON read by meaning (no line numbers there). */
function Where({ text }: { text: string }) {
  return (
    <div
      className="truncate border-y border-ink-line/50 bg-periwinkle/8 px-3 py-1 font-talk text-xs text-taupe"
      title={text}
    >
      {text}
    </div>
  );
}

/** A merge's change: who changed it, which side is in use, Both where both can be kept, and how it was. */
function MergeBar({
  chunk,
  pick,
  sides,
  onPick,
}: {
  chunk: Chunk;
  pick: Pick | undefined;
  sides: Sides;
  onPick: (p: Pick) => void;
}) {
  const [showOld, setShowOld] = useState(false);
  const open = pick === undefined;
  return (
    <>
      <div
        className={cn(
          "flex min-h-9 flex-wrap items-center gap-x-3 gap-y-1 border-y border-ink-line/50 px-3 py-1 font-talk text-xs",
          open ? "bg-butter/10 text-butter" : "bg-ink-2/60 text-taupe",
        )}
      >
        <span className="min-w-0 flex-1 truncate" title={chunk.where}>
          {chunk.where ? `${chunk.where} · ` : ""}
          {mergeNote(chunk, pick, sides)}
        </span>
        {chunk.o && chunk.o.length > 0 && (
          <IconButton
            icon={History}
            size="sm"
            pressed={showOld}
            label={showOld ? "Hide how it was" : "How it was before either side changed it"}
            onClick={() => setShowOld((v) => !v)}
          />
        )}
        <Segmented<Pick | "">
          value={pick ?? ""}
          label="Use"
          className="p-0.5 text-xs"
          onChange={(v) => v && onPick(v)}
          options={[
            { value: "a", label: sides.a.label },
            { value: "b", label: sides.b.label },
            ...(chunk.canBoth
              ? [
                  {
                    value: "both" as const,
                    label: "Both",
                    title: "Keep the lines of both sides, one after the other",
                  },
                ]
              : []),
          ]}
        />
      </div>
      {showOld && chunk.o && (
        <pre
          className={cn(
            TEXT,
            "border-b border-ink-line/50 bg-ink-2/40 px-4 py-2 whitespace-pre-wrap text-taupe",
          )}
        >
          {chunk.o.join("\n") || "(nothing)"}
        </pre>
      )}
    </>
  );
}

function mergeNote(chunk: Chunk, pick: Pick | undefined, sides: Sides) {
  if (pick === undefined) return "Changed on both sides: pick one";
  const using = pick === "both" ? "both" : sides[pick].label.toLowerCase();
  if (chunk.auto)
    return `Only ${sides[chunk.auto].label.toLowerCase()} changed this · using ${using}`;
  return `Changed on both sides · using ${using}`;
}

/** An image or other file that can only be taken whole: whether each side has it; click a side to use it. */
function BinaryRow({ file, pick }: { file: FileDiff; pick: FilePicks }) {
  const chunk = file.chunks[0];
  const p = pickOf(pick.picks, chunk);
  const say = (s: "a" | "b"): ReactNode =>
    file.status === (s === "a" ? "added" : "deleted") ? "No file" : "An image or other file";
  return (
    <div className="grid grid-cols-2 font-talk text-sm">
      {(["a", "b"] as const).map((s) => (
        <button
          key={s}
          type="button"
          aria-pressed={p === s}
          onClick={() => pick.onPick(chunk.id, s)}
          className={cn(
            "flex items-center gap-2 px-4 py-3 text-left transition-opacity",
            s === "b" && "border-l border-ink-line",
            p === s ? "text-paper" : "text-taupe opacity-60 hover:opacity-100",
          )}
          style={
            p === s ? { background: `color-mix(in srgb, var(--${s}) 15%, transparent)` } : undefined
          }
        >
          {p === s && <Check className="h-4 w-4" style={{ color: `var(--${s})` }} />}
          {say(s)}
        </button>
      ))}
    </div>
  );
}
