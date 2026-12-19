import { Search } from "lucide-react";
import { useEffect, useMemo, useRef, useState, type ReactNode, type RefObject } from "react";
import { createPortal } from "react-dom";
import {
  chipsFor,
  chipsOn,
  groupsFor,
  remember,
  saveChipsOn,
  sourcesOn,
  type Group,
  type Hit,
  type SearchSetup,
  type SearchSource,
} from "@/shared/lib/finder";
import { useHotkeys } from "@/shared/lib/hotkeys";
import { useSettings } from "@/shared/lib/settings";
import { useMemoOn } from "@/shared/lib/useMemoOn";
import { Chip } from "@game-tools/ui/chip";
import { cn } from "@game-tools/ui/cn";
import { MenuMarker, MenuRule } from "@game-tools/ui/menu";
import { AnimatePresence, m, spring } from "@game-tools/ui/motion";
import { surfaceCls } from "@game-tools/ui/popover";

/* The finder (Ctrl+K): one search for the whole app, the same in every tool. A pill in the middle of the top bar
   opens it: the pill morphs into a wide panel a fifth of the way down the page (the page dims behind it), and the
   chips and the list unfold out of it. Chips (over the field) are the filters from the settings, each searching some
   sources in its own order; several can be on at once, and the ones on are remembered (the same in every tool).
   Nothing typed: the things picked lately. Typed: the hits, each source under its name, in the chips' order and each
   chip's own (inside a chip the tool you're in first, unless turned off). ↑ ↓ pick, Enter opens, Tab steps to the next chip
   alone, Esc closes.

   The sources are shared/lib/finder.ts (app/search.ts has them all): each loads what it needs and answers a query.
   Matching is shared/lib/fuzzy.ts (names fuzzy, text by words with a snippet). */

/** The last query: reopening keeps it, selected so typing replaces it. */
let lastQuery = "";
const PLACEHOLDER = "Search…";
// fills the place the top bar gives it (tool-page.tsx `pillPlace`)
const pillCls = "h-8 w-full";
/** The pill's parts and the panel's share ids, so each part travels to its place. */
const ids = (tool: string) => ({
  panel: `finder${tool}`,
  icon: `finder${tool}-icon`,
  text: `finder${tool}-text`,
  marker: `finder${tool}-marker`,
  list: `finder${tool}-hits`,
});
type Ids = ReturnType<typeof ids>;
/** The pill's parts measure their layout only when this changes (never): they don't animate when the top bar moves
 *  or resizes them, only when they morph to or from the panel. It must differ from the panel's (0), as Motion morphs
 *  between two shared-layout parts only when their dependencies differ. */
const pillDep = 1;

/** The pill in the top bar's middle, Ctrl+K, and the finder it opens. `tool`: the tool's path. */
export function FindPill({ tool }: { tool: string }) {
  const [open, setOpen] = useState(false);
  const id = ids(tool);
  useHotkeys({ "mod+k": () => setOpen(true) });
  return (
    <>
      {/* while open, a stand-in keeps the bar's layout: the pill itself became the panel */}
      {open ? (
        <span aria-hidden className={pillCls} />
      ) : (
        <m.button
          layoutId={id.panel}
          layoutDependency={pillDep}
          transition={spring.morph}
          onClick={() => setOpen(true)}
          title="Search everything (Ctrl+K)"
          style={{ borderRadius: 10 }}
          className={cn(
            pillCls,
            "flex items-center gap-2 border border-ink-line bg-ink-2 px-3 text-left @max-5xl:justify-center @max-5xl:px-0 text-taupe transition-colors hover:border-bone/40 hover:text-bone disabled:pointer-events-none disabled:opacity-50",
          )}
        >
          <m.span
            layoutId={id.icon}
            layout="position"
            layoutDependency={pillDep}
            transition={spring.morph}
          >
            <Search className="h-4 w-4 shrink-0" />
          </m.span>
          <m.span
            layoutId={id.text}
            layout="position"
            layoutDependency={pillDep}
            transition={spring.morph}
            className="min-w-0 flex-1 truncate font-talk text-sm @max-5xl:hidden"
          >
            {PLACEHOLDER}
          </m.span>
          <kbd className="shrink-0 font-talk text-xs text-taupe/80 @max-6xl:hidden">Ctrl K</kbd>
        </m.button>
      )}
      {createPortal(
        <AnimatePresence>
          {open && <Finder key="finder" id={id} tool={tool} onClose={() => setOpen(false)} />}
        </AnimatePresence>,
        document.body,
      )}
    </>
  );
}

/** The panel's insides: kept undistorted while the panel changes size (`layout="position"`: they only move, their
 *  own size snaps), unfolding just after it opens. */
const unfold = (i: number) => ({
  layout: "position" as const,
  initial: { opacity: 0, y: -6 },
  animate: {
    opacity: 1,
    y: 0,
    transition: { delay: 0.06 + i * 0.05, duration: 0.18 },
  },
  exit: { opacity: 0, transition: { duration: 0.08 } },
});

/** The settings' filters (lib/settings.ts), kept the same object while they don't change. */
function useSearchSetup(): SearchSetup {
  const s = useSettings();
  return useMemo(
    () => ({ filters: s.searchFilters, currentFirst: s.searchCurrentFirst }),
    [s.searchFilters, s.searchCurrentFirst],
  );
}

function Finder({ id, tool, onClose }: { id: Ids; tool: string; onClose: () => void }) {
  const order = useSearchSetup();
  const chips = useMemo(() => chipsFor(order), [order]);
  const [on, setOn] = useState(() => chipsOn(chips));
  const [q, setQ] = useState(lastQuery);
  const input = useRef<HTMLInputElement>(null);
  const sources = useMemo(() => sourcesOn(order, tool, on), [order, tool, on]);
  const loads = useLoads(sources);
  // `loads.tick`: a source finished loading, so its hits are there now
  const groups = useMemoOn([order, tool, on, q, loads.tick, loads.pending], () =>
    groupsFor(order, tool, on, q, loads.pending),
  );
  const flat = groups.flatMap((g) => g.items);
  const nav = useListNav(flat.length, q, on);

  useEffect(() => saveChipsOn(on), [on]);
  useEffect(() => {
    lastQuery = q;
  }, [q]);
  useEffect(() => {
    const back = document.activeElement as HTMLElement | null;
    input.current?.select();
    return () => back?.focus?.();
  }, []);

  const pick = (hit: Hit | undefined) => {
    if (!hit) return;
    remember(hit);
    onClose();
    hit.pick();
  };
  const toggle = (f: string) => {
    setOn((o) => (!o.includes(f) ? [...o, f] : o.length > 1 ? o.filter((x) => x !== f) : o));
    input.current?.focus();
  };
  /** Tab: the next chip alone (Shift: the one before). */
  const step = (by: number) => {
    const at = chips.findIndex((c) => c.id === on[0]);
    setOn([chips[(at + by + chips.length) % chips.length].id]);
  };
  const keys: Record<string, (shift: boolean) => void> = {
    ArrowDown: () => nav.move(1),
    ArrowUp: () => nav.move(-1),
    Enter: () => pick(flat[nav.sel]),
    Escape: onClose,
    Tab: (shift) => step(shift ? -1 : 1),
  };

  return (
    <>
      <m.div
        aria-hidden
        className="fixed inset-0 z-[60] bg-ink/55"
        initial={{ opacity: 0 }}
        animate={{ opacity: 1, transition: { duration: 0.2 } }}
        exit={{ opacity: 0, transition: { duration: 0.18 } }}
        onPointerDown={onClose}
      />
      <div className="pointer-events-none fixed inset-x-0 top-[18vh] z-[61] flex justify-center px-6">
        <m.div
          layoutId={id.panel}
          // morphs only out of the pill and back: while open, new hits change its height at once (an animated
          // height would stretch the text in it)
          layoutDependency={0}
          transition={spring.morph}
          // on close it fades while the pill grows back out of it (without this it lingers until the pill settles,
          // which takes long when the page re-lays out the bar at the same time)
          exit={{ opacity: 0, transition: { duration: 0.16 } }}
          // reopened mid-fade (Ctrl+K right after closing), AnimatePresence revives this same panel: without an
          // `animate` it would stay at the faded opacity, invisible. No `initial`, so a fresh open doesn't fade in.
          animate={{ opacity: 1, transition: { duration: 0.12 } }}
          role="dialog"
          aria-label="Search"
          style={{ borderRadius: 12 }}
          className={cn(surfaceCls, "pointer-events-auto w-[min(42rem,100%)] overflow-hidden")}
        >
          <m.div {...unfold(0)} className="flex flex-wrap gap-1.5 px-4 pt-3">
            {chips.map((c) => (
              <Chip
                key={c.id}
                color="var(--color-caramel)"
                pressed={on.includes(c.id)}
                onClick={() => toggle(c.id)}
              >
                {c.label}
              </Chip>
            ))}
          </m.div>
          <m.div
            layout="position"
            className="flex h-12 items-center gap-3 border-b border-ink-line/60 px-4"
          >
            <m.span layoutId={id.icon} layout="position" transition={spring.morph}>
              <Search className="h-4 w-4 shrink-0 text-caramel" />
            </m.span>
            <m.div
              layoutId={id.text}
              layout="position"
              transition={spring.morph}
              className="h-full min-w-0 flex-1"
            >
              <input
                ref={input}
                value={q}
                onChange={(e) => setQ(e.target.value)}
                placeholder={PLACEHOLDER}
                aria-label="Search"
                role="combobox"
                aria-expanded
                aria-controls={id.list}
                aria-activedescendant={flat[nav.sel] ? `${id.list}-${nav.sel}` : undefined}
                onKeyDown={(e) => {
                  if (!Object.hasOwn(keys, e.key)) return;
                  e.preventDefault();
                  keys[e.key](e.shiftKey);
                }}
                className="h-full w-full bg-transparent font-talk text-lg text-paper placeholder:text-taupe focus:outline-hidden"
              />
            </m.div>
            <kbd className="shrink-0 font-talk text-xs text-taupe">esc</kbd>
          </m.div>
          <m.div {...unfold(1)} className="max-h-[56vh] overflow-y-auto px-4 py-2.5">
            <HitList
              id={id}
              typed={!!q.trim()}
              groups={groups}
              pending={loads.pending}
              sel={nav.sel}
              setSel={nav.setSel}
              listRef={nav.listRef}
              onPick={pick}
            />
          </m.div>
        </m.div>
      </div>
    </>
  );
}

/** The groups under their headings; the highlighted hit has the marker. */
function HitList({
  id,
  typed,
  groups,
  pending,
  sel,
  setSel,
  listRef,
  onPick,
}: {
  id: Ids;
  /** something is typed (no groups: nothing found) */
  typed: boolean;
  groups: Group[];
  pending: Set<string>;
  sel: number;
  setSel: (i: number) => void;
  listRef: RefObject<HTMLUListElement | null>;
  onPick: (hit: Hit) => void;
}) {
  if (!groups.length)
    return (
      <p className="py-1 font-talk text-sm text-taupe">
        {typed
          ? "Nothing found."
          : "Type to find. ↑ ↓ to pick, Enter to open, Tab for the next chip."}
      </p>
    );
  let n = 0;
  return (
    <ul ref={listRef} id={id.list} role="listbox" className="space-y-2.5">
      {groups.map((g) => (
        <li key={g.source ?? g.label}>
          <p className="pb-1 font-sans text-xs uppercase tracking-wider text-taupe">{g.label}</p>
          <MenuRule>
            {g.items.map((hit, j) => {
              const i = n++;
              const prev = g.items[j - 1];
              return (
                <Row
                  key={`${hit.f}\n${hit.key}`}
                  id={`${id.list}-${i}`}
                  i={i}
                  hit={hit}
                  // another line of the same file or page as the row above: its snippet only
                  more={
                    !!hit.snippet &&
                    !!prev?.snippet &&
                    prev.title === hit.title &&
                    prev.detail === hit.detail
                  }
                  active={i === sel}
                  marker={id.marker}
                  onPick={() => onPick(hit)}
                  onHover={() => setSel(i)}
                />
              );
            })}
            {!g.items.length && (
              <li className="py-1 pl-3 font-talk text-sm text-taupe">
                {g.source && pending.has(g.source) ? "Reading…" : "Nothing found."}
              </li>
            )}
          </MenuRule>
        </li>
      ))}
    </ul>
  );
}

/** The highlighted row: back to the first on a new query or chips, kept inside the list and in view. */
function useListNav(count: number, q: string, on: string[]) {
  const [sel, setSel] = useState(0);
  const listRef = useRef<HTMLUListElement>(null);
  useEffect(() => setSel(0), [q, on]);
  useEffect(() => setSel((i) => Math.max(0, Math.min(i, count - 1))), [count]);
  useEffect(() => {
    listRef.current?.querySelector(`[data-i="${sel}"]`)?.scrollIntoView({ block: "nearest" });
  }, [sel]);
  const move = (by: number) => setSel((i) => Math.max(0, Math.min(i + by, count - 1)));
  return { sel, setSel, move, listRef };
}

/** Loads the sources that are on (each once per opening); `tick` changes when one finishes. */
function useLoads(sources: SearchSource[]) {
  const [tick, setTick] = useState(0);
  const [pending, setPending] = useState<Set<string>>(new Set());
  const started = useRef(new Set<string>());
  // while the panel is open: a load still running when the chips change must still clear its "Reading…"
  const live = useRef(true);
  useEffect(
    () => () => {
      live.current = false;
    },
    [],
  );
  useEffect(() => {
    live.current = true;
    const finish = (id: string) => {
      if (!live.current) return;
      setPending((p) => new Set([...p].filter((x) => x !== id)));
      setTick((t) => t + 1);
    };
    for (const s of sources) {
      if (!s.load || started.current.has(s.id)) continue;
      started.current.add(s.id);
      setPending((p) => new Set(p).add(s.id));
      void s.load().then(
        () => finish(s.id),
        () => finish(s.id),
      );
    }
  }, [sources]);
  return { tick, pending };
}

function Row({
  id,
  i,
  hit,
  more,
  active,
  marker,
  onPick,
  onHover,
}: {
  id: string;
  i: number;
  hit: Hit;
  more: boolean;
  active: boolean;
  marker: string;
  onPick: () => void;
  onHover: () => void;
}) {
  return (
    <li
      id={id}
      data-i={i}
      role="option"
      aria-selected={active}
      // mousedown: before the field loses focus
      onMouseDown={(e) => {
        e.preventDefault();
        onPick();
      }}
      onMouseMove={onHover}
      className={cn(
        "relative cursor-pointer py-1 pl-3 pr-1 transition-colors",
        active ? "text-paper" : "text-bone/80",
      )}
    >
      {active && <MenuMarker layoutId={marker} color={hit.color} />}
      {!more && (
        <span className="flex items-baseline gap-3">
          <span className="min-w-0 max-w-full shrink-0 truncate font-sans text-base">
            {hit.title ? (
              <Lit text={hit.title} marks={hit.marks} />
            ) : (
              <i className="text-taupe">untitled</i>
            )}
          </span>
          {hit.detail && (
            <span className="min-w-0 truncate font-talk text-xs text-taupe">{hit.detail}</span>
          )}
        </span>
      )}
      {hit.snippet && (
        <span className={cn("flex gap-2 font-talk text-xs text-bone", !more && "mt-0.5")}>
          {hit.snippet.line !== undefined && (
            <span className="w-7 shrink-0 text-right tabular-nums text-taupe">
              {hit.snippet.line + 1}
            </span>
          )}
          <span className="min-w-0 line-clamp-2">
            <Lit text={hit.snippet.text} marks={hit.snippet.marks} />
          </span>
        </span>
      )}
    </li>
  );
}

/** `text` with the characters at `marks` lit, as runs. */
function Lit({ text, marks }: { text: string; marks?: number[] }) {
  if (!marks?.length) return <>{text}</>;
  const lit = new Set(marks);
  const runs: { on: boolean; text: string }[] = [];
  for (let i = 0; i < text.length; i++) {
    const on = lit.has(i);
    const last = runs.at(-1);
    if (last && last.on === on) last.text += text[i];
    else runs.push({ on, text: text[i] });
  }
  return (
    <>
      {runs.map((r, k): ReactNode =>
        r.on ? (
          <mark key={k} className="bg-transparent text-caramel">
            {r.text}
          </mark>
        ) : (
          r.text
        ),
      )}
    </>
  );
}
