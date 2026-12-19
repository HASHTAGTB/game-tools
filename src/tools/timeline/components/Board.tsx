import { spotlight } from "@game-tools/ui/flair";
import {
  memo,
  useEffect,
  useEffectEvent,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
  type Dispatch,
  type PointerEvent as RPointerEvent,
  type RefObject,
  type SetStateAction,
} from "react";
import { useMemoOn } from "@/shared/lib/useMemoOn";
import { ChevronsLeftRight, ChevronsRightLeft, Plus, X } from "lucide-react";
import { cn } from "@game-tools/ui/cn";
import { IconButton } from "@game-tools/ui/icon-button";
import { visible } from "../lib/colors";
import {
  BASE_COL_W,
  CARD_H,
  columnAt,
  LANE_PAD,
  laneDefs,
  layout,
  ROW_H,
  UNSORTED,
  type Card,
  type Lane,
  type Layout,
} from "../lib/layout";
import { arrowsOf, drawOrder, stubsOf } from "../lib/arrows";
import {
  allEvents,
  castOf,
  docDims,
  findEvent,
  insertColumn,
  moveEvent,
  randomId,
  removeColumn,
  swapIn,
  threadsOf,
} from "../lib/model";
import type { Doc } from "../lib/model";
import { catIdOf, groupOf, idsOf, setIds } from "../lib/dims";
import type { Chapter, Filter, GroupBy, StoryEvent } from "../lib/types";
import { nav } from "../lib/nav";
import { useGame } from "@/shared/lib/game";
import { useTimeline } from "../state";
import { usePick } from "@/shared/lib/usePick";
import { BoardArrows } from "./BoardArrows";
import { BoardCard, type CardColors, type CardHandlers } from "./BoardCard";
import { at, useLanding, useZoomAnchor } from "./boardMotion";

const LABEL_W = 132;
const TITLE_H = 46;
const COLS_H = 24;
const HEADER_H = TITLE_H + COLS_H;

/** Flash a card or chapter title once the board has scrolled to it, so the eye finds it. */
function ping(el: Element | null | undefined) {
  if (!el) return;
  el.classList.remove("board-ping");
  el.getBoundingClientRect(); // reflow: restart the animation if it's still running
  el.classList.add("board-ping");
  setTimeout(() => el.classList.remove("board-ping"), 1300);
}

type Drag =
  | {
      kind: "move";
      id: string;
      lane: Lane;
      startX: number;
      startY: number;
      offX: number;
      offY: number;
      w: number;
      h: number;
      started: boolean;
    }
  | { kind: "resize"; id: string; chapter: string; col: number }
  | { kind: "connect"; id: string };

type Edit = (fn: (d: Doc) => void, key?: string) => void;
type Pt = { x: number; y: number };
type Slot = { key: string; x: number; y: number; w: number; h: number };
type Moving = Extract<Drag, { kind: "move" }>;

/** The board's lanes, colours and layout, from the document, the filter, the zoom and the folded chapters. */
function useBoardLayout() {
  const { doc, filter, zoom, folded } = usePick(useTimeline, "doc", "filter", "zoom", "folded");
  const game = useGame((g) => g.manifest);
  // the game's manifest also goes into the cast
  const cast = useMemoOn([doc.roster, doc.chapters, game], () => castOf(doc.roster, doc.chapters));
  const threads = useMemo(() => threadsOf(doc.threads, doc.chapters), [doc.threads, doc.chapters]);
  const charColor = useMemo(() => new Map(cast.map((c) => [c.id, visible(c.color)])), [cast]);
  const threadColor = useMemo(
    () => new Map(threads.map((t) => [t.id, visible(t.color)])),
    [threads],
  );
  const nameOf = useMemo(() => new Map(cast.map((c) => [c.id, c.name])), [cast]);
  // characters and threads as above, plus the categories
  const dims = useMemoOn([doc, cast, threads], () => docDims(doc));
  const group = groupOf(filter, dims);
  const lanes = useMemo(
    () =>
      laneDefs(
        filter,
        group,
        dims,
        allEvents(doc.chapters).map((x) => x.event),
      ),
    [filter, group, dims, doc.chapters],
  );
  const colW = Math.round(BASE_COL_W * zoom);
  const lay: Layout = useMemo(
    () => layout(doc.chapters, lanes, filter, group, colW, folded),
    [doc.chapters, lanes, filter, group, colW, folded],
  );
  return { charColor, threadColor, nameOf, colW, lay };
}

/** Calls `go` once the scroller has stopped changing size (the Inspector slides in over 300ms when an event gets
 *  picked), and at most `max` ms later. */
function whenSteady(el: HTMLElement, go: () => void, quiet = 60, max = 500) {
  let done = false;
  let t = 0;
  const finish = () => {
    if (done) return;
    done = true;
    ro.disconnect();
    clearTimeout(t);
    clearTimeout(cap);
    go();
  };
  const ro = new ResizeObserver(() => {
    clearTimeout(t);
    t = window.setTimeout(finish, quiet);
  });
  ro.observe(el);
  t = window.setTimeout(finish, quiet);
  const cap = window.setTimeout(finish, max);
}

/** Where the scroller goes so `box` sits in the middle of the visible track (the lane names and the chapter heads
 *  stay stuck over it). A card bigger than the view lines up its top left instead. */
function centeredOn(el: HTMLElement, box: Card["box"]) {
  const w = el.clientWidth - LABEL_W,
    h = el.clientHeight - HEADER_H;
  const left = box.w + 48 > w ? box.x - 24 : box.x + box.w / 2 - w / 2;
  const top = box.h + 40 > h ? box.y - 20 : box.y + box.h / 2 - h / 2;
  return { left: Math.max(0, left), top: Math.max(0, top) };
}

/** The sidebar and the checks jump to a chapter or an event on the board (`nav`). While a jump to an event runs,
 *  `centering` is on, so the picked-card nudge (useKeepPickedInView) leaves it alone. */
function useBoardNav(
  lay: Layout,
  scroller: RefObject<HTMLDivElement | null>,
  track: RefObject<HTMLDivElement | null>,
  centering: RefObject<boolean>,
) {
  const latest = useEffectEvent(() => lay);
  useEffect(() => {
    let end = 0;
    Object.assign(nav, {
      toChapter: (id: string) => {
        const pc = lay.chapters.find((c) => c.chapter.id === id);
        if (pc) scroller.current?.scrollTo({ left: Math.max(0, pc.x - 24), behavior: "smooth" });
        ping(scroller.current?.querySelector(`[data-chapter="${CSS.escape(id)}"]`));
      },
      toEvent: (id: string) => {
        const el = scroller.current;
        if (!el) return;
        centering.current = true;
        clearTimeout(end);
        // the board may still be getting narrower: aim once it has its final size
        whenSteady(el, () => {
          const c = latest().primary.get(id);
          if (c) el.scrollTo({ ...centeredOn(el, c.box), behavior: "smooth" });
          // the other cards dim for a moment so this one stands alone (Spotlight, as in the Scenes checks)
          const card = track.current?.querySelector<HTMLElement>(
            `[data-event="${CSS.escape(id)}"][data-primary]`,
          );
          if (card && track.current) spotlight(card, track.current, "[data-event]");
          end = window.setTimeout(() => (centering.current = false), 700);
        });
      },
    });
  }, [lay, scroller, track, centering]);
}

/** Picking an event opens the Inspector, which makes the board narrower: once it's open, keep the card in view.
 *  Not while `nav` is centring a card: that already waits for the Inspector. */
function useKeepPickedInView(
  pickedEvent: string | null,
  lay: Layout,
  scroller: RefObject<HTMLDivElement | null>,
  centering: RefObject<boolean>,
) {
  const cards = useEffectEvent(() => lay.primary);
  useEffect(() => {
    if (!pickedEvent) return;
    const primary = cards();
    const t = setTimeout(() => {
      const c = primary.get(pickedEvent),
        el = scroller.current;
      if (!c || !el || centering.current) return;
      const over = c.box.x + c.box.w + 24 - (el.scrollLeft + el.clientWidth);
      if (over > 0)
        el.scrollBy({
          left: Math.min(over, c.box.x - el.scrollLeft - LABEL_W - 24),
          behavior: "smooth",
        });
    }, 320);
    return () => clearTimeout(t);
  }, [pickedEvent, scroller, centering]);
}

const laneAt = (lay: Layout, y: number) => lay.lanes.find((l) => y >= l.y && y < l.y + l.h) ?? null;

/** Where a dragged card would land: chapter column under the pointer, lane under it. */
function dropTarget(lay: Layout, d: Moving, p: Pt) {
  const t = columnAt(lay, p.x - d.offX + Math.min(24, d.w / 2));
  const lane = laneAt(lay, p.y) ?? d.lane;
  return t ? { ...t, lane } : null;
}

/** A card dropped: it moves to the column, and (grouped by characters, threads or a category) from its lane to the
 *  new one. */
function dropCard(
  doc: Doc,
  d: Moving,
  t: NonNullable<ReturnType<typeof dropTarget>>,
  group: GroupBy,
) {
  moveEvent(doc.chapters, d.id, t.chapter.id, t.col);
  if (group === "none" || t.lane.key === d.lane.key) return;
  const f = findEvent(doc.chapters, d.id)!;
  const ids = idsOf(f.event, group);
  const to = t.lane.key === UNSORTED ? null : t.lane.id;
  // already on that lane too (a shared event): swapping would just drop this lane's character / thread / item
  if (to && ids.includes(to)) return;
  setIds(f.event, group, swapIn(ids, d.lane.id, to));
}

/** An arrow dragged from `from` to the card under the pointer. */
function connectTo(edit: Edit, from: string, e: RPointerEvent) {
  const to = document.elementFromPoint(e.clientX, e.clientY)?.closest<HTMLElement>("[data-event]")
    ?.dataset.event;
  if (!to || to === from) return;
  edit((doc) => {
    const f = findEvent(doc.chapters, from);
    if (!f || f.event.links?.some((l) => l.to === to)) return;
    (f.event.links ??= []).push({ to });
  });
}

/** Dragging on the board: moving a card, stretching it over columns, drawing an arrow from it. */
function useBoardDrag(
  lay: Layout,
  track: RefObject<HTMLDivElement | null>,
  land: (id: string, x: number, y: number) => void,
) {
  const { select, edit } = usePick(useTimeline, "select", "edit");
  const [drag, setDrag] = useState<Drag | null>(null);
  const dragRef = useRef<Drag | null>(null);
  const [pointer, setPointer] = useState<Pt | null>(null);

  const trackPos = (e: { clientX: number; clientY: number }) => {
    const r = track.current!.getBoundingClientRect();
    return { x: e.clientX - r.left, y: e.clientY - r.top };
  };

  const begin = (d: Drag, e: RPointerEvent) => {
    e.stopPropagation();
    e.currentTarget.setPointerCapture(e.pointerId);
    dragRef.current = d;
    setDrag(d);
    setPointer(trackPos(e));
  };

  const resizeTo = (d: Extract<Drag, { kind: "resize" }>, p: Pt) => {
    const t = columnAt(lay, p.x);
    if (!t || t.chapter.id !== d.chapter) return;
    const span = Math.max(1, t.col - d.col + 1);
    edit((doc) => {
      const f = findEvent(doc.chapters, d.id);
      if (!f) return;
      if (span > 1) f.event.span = span;
      else delete f.event.span;
    }, `resize:${d.id}`);
  };

  const onMove = (e: RPointerEvent) => {
    const d = dragRef.current;
    if (!d) return;
    if (d.kind === "move" && !d.started) {
      if (Math.abs(e.clientX - d.startX) < 4 && Math.abs(e.clientY - d.startY) < 4) return;
      d.started = true;
    }
    const p = trackPos(e);
    setPointer(p);
    if (d.kind === "resize") resizeTo(d, p);
  };

  const moveEnd = (d: Moving, e: RPointerEvent) => {
    const p = trackPos(e);
    land(d.id, p.x - d.offX, p.y - d.offY);
    const t = dropTarget(lay, d, p);
    if (!t) return;
    edit((doc) => dropCard(doc, d, t, lay.group));
    select({ kind: "event", id: d.id });
  };

  const onUp = (e: RPointerEvent) => {
    const d = dragRef.current;
    dragRef.current = null;
    setDrag(null);
    setPointer(null);
    if (!d || d.kind === "resize") return;
    if (d.kind === "connect") connectTo(edit, d.id, e);
    if (d.kind === "move" && d.started) return moveEnd(d, e);
    select({ kind: "event", id: d.id });
  };

  const moving = drag?.kind === "move" && drag.started ? drag : null;
  return { drag, pointer, moving, begin, onMove, onUp, trackPos };
}

type BoardDrag = ReturnType<typeof useBoardDrag>;

/** The free spot a double-click at `p` would fill: only where the lane is empty in that column. */
function slotAt(lay: Layout, p: Pt): Slot | null {
  const t = columnAt(lay, p.x),
    lane = laneAt(lay, p.y);
  if (!t || !lane) return null;
  const col = lay.chapters.find((c) => c.chapter.id === t.chapter.id)?.columns[t.col];
  if (!col?.w) return null;
  const x = col.x + 3,
    w = col.w - 6;
  const near = lay.cards.filter((c) => c.lane.key === lane.key && c.chapter.id === t.chapter.id);
  if (near.some((c) => c.box.x < x + w && c.box.x + c.box.w > x)) return null;
  // same height as the chapter's other cards in this lane (crowded lanes squash them)
  const top = near.reduce<Card | null>((a, c) => (!a || c.box.y < a.box.y ? c : a), null);
  const h = top?.box.h ?? CARD_H;
  return {
    key: `${lane.key}:${t.chapter.id}:${t.col}`,
    x,
    w,
    h,
    y: top ? top.box.y : lane.y + LANE_PAD + (ROW_H - CARD_H) / 2,
  };
}

/** A new event belongs to its lane, and to what is being looked at. */
function newEvent(filter: Filter, group: GroupBy, lane: Lane, col: number): StoryEvent {
  const ev: StoryEvent = {
    id: randomId(),
    title: "",
    col,
    chars: [...filter.chars],
    threads: [...filter.threads],
  };
  for (const [cat, ids] of Object.entries(filter.cats)) setIds(ev, `cat:${cat}`, [...ids]);
  if (group !== "none") setIds(ev, group, lane.id ? [lane.id] : []);
  return ev;
}

/** A card's colour: its lane's, else its first thread's, else its first character's. */
function cardColor(c: Card, charColor: Map<string, string>, threadColor: Map<string, string>) {
  if (c.lane.id) return visible(c.lane.color);
  const t = c.event.threads[0],
    ch = c.event.chars[0];
  return (t && threadColor.get(t)) || (ch && charColor.get(ch)) || "var(--color-bone)";
}

/** Cards keep their identity when they change lane (regrouping, dragging), so they slide there instead of popping:
 *  an event's n-th copy is always the same element. */
function copyKeysOf(lay: Layout) {
  const seen = new Map<string, number>();
  return lay.cards.map((c) => {
    const n = seen.get(c.event.id) ?? 0;
    seen.set(c.event.id, n + 1);
    return `${c.event.id}#${n}`;
  });
}

/** Where a dragged card would go, as a box over the columns it would cover. */
function targetBoxOf(lay: Layout, chapters: Chapter[], moving: Moving | null, pointer: Pt | null) {
  const target = moving && pointer ? dropTarget(lay, moving, pointer) : null;
  if (!target || !moving) return null;
  const pc = lay.chapters.find((c) => c.chapter.id === target.chapter.id)!;
  const ev = findEvent(chapters, moving.id)?.event;
  const cols = pc.columns.slice(target.col, target.col + (ev?.span ?? 1)).filter((c) => c.w > 0);
  if (!cols.length) return null;
  return {
    x: cols[0].x,
    w: cols.reduce((s, c) => s + c.w, 0),
    y: target.lane.y,
    h: target.lane.h,
  };
}

/** The board's layout and how it moves: zoom, landing cards, jumps from elsewhere, dragging. */
function useBoardView() {
  const { zoom, selection } = usePick(useTimeline, "zoom", "selection");
  const scroller = useRef<HTMLDivElement>(null);
  const track = useRef<HTMLDivElement>(null);
  const { charColor, threadColor, nameOf, colW, lay } = useBoardLayout();
  const animate = useZoomAnchor(scroller, zoom, colW, LABEL_W);
  const land = useLanding(track, lay);
  const added = useJustAdded();
  const centering = useRef(false);
  useBoardNav(lay, scroller, track, centering);
  const selected = selection?.kind === "event" ? selection.id : null;
  useKeepPickedInView(selected, lay, scroller, centering);
  const dr = useBoardDrag(lay, track, land);
  const colorOf = (c: Card) => cardColor(c, charColor, threadColor);
  // one object while the maps stay, so a hover doesn't redraw every card (BoardCard is memoised)
  const colors = useMemo(
    () => ({ threadColor, charColor, nameOf }),
    [threadColor, charColor, nameOf],
  );
  return {
    scroller,
    track,
    lay,
    animate,
    added,
    selected,
    dr,
    colorOf,
    colors,
  };
}

/** The event just added here: its card drops in (cards that appear because of a filter or a load don't). Cleared
 *  after every render. */
function useJustAdded() {
  const added = useRef<string | null>(null);
  useEffect(() => {
    added.current = null;
  });
  return added;
}

/** The arrows between cards, the stubs to cards out of view, and the order they're drawn and arrive in. */
function useArrows(lay: Layout, selected: string | null) {
  const chapters = useTimeline((s) => s.doc.chapters);
  const arrows = useMemo(() => arrowsOf(lay), [lay]);
  const stubs = useMemo(() => stubsOf(lay, chapters), [lay, chapters]);
  const { arriveAt, drawAt } = useMemo(() => drawOrder(arrows, selected), [arrows, selected]);
  return { arrows, stubs, arriveAt, drawAt };
}

export function Board({ flagged }: { flagged: Map<string, "error" | "warning" | "info"> }) {
  const { doc, select } = usePick(useTimeline, "doc", "select");
  const v = useBoardView();
  const { scroller, track, lay, selected, dr, added } = v;
  const { drag, pointer, moving } = dr;
  const { slot, onTrackDouble, onHover, clearSlot } = useTrackSlot(lay, dr, added);
  const [hover, setHover] = useState<string | null>(null);
  const [hoverLink, setHoverLink] = useState<string | null>(null);
  const focus = selected ?? hover;
  const { arrows, stubs, arriveAt, drawAt } = useArrows(lay, selected);

  return (
    <div
      ref={scroller}
      className={cn(
        "relative min-h-0 flex-1 overflow-auto overscroll-contain",
        // opaque, so Chrome scrolls it on the GPU instead of repainting every card each frame
        "bg-ink",
        (!v.animate || drag) && "board-still",
      )}
    >
      <div className="relative" style={{ width: LABEL_W + lay.width + 120, minHeight: "100%" }}>
        <ChapterHeads lay={lay} />

        {/* lanes */}
        <div className="flex">
          <LaneLabels lay={lay} />

          <div
            ref={track}
            className="relative shrink-0"
            style={{ width: lay.width, height: lay.height }}
            onDoubleClick={onTrackDouble}
            onPointerMove={drag ? dr.onMove : onHover}
            onPointerLeave={clearSlot}
          >
            <TrackRules lay={lay} />
            {slot && !drag && <SlotHint slot={slot} />}
            <TargetBox box={targetBoxOf(lay, doc.chapters, moving, pointer)} />

            <BoardArrows
              lay={lay}
              arrows={arrows}
              stubs={stubs}
              focus={focus}
              selected={selected}
              hoverLink={hoverLink}
              setHoverLink={setHoverLink}
              drawAt={drawAt}
              colorOf={v.colorOf}
              onSelect={(id) => select({ kind: "event", id })}
              connecting={connectingOf(drag, pointer)}
            />

            <BoardCards
              lay={lay}
              added={added.current}
              colorOf={v.colorOf}
              selected={selected}
              focus={focus}
              flagged={flagged}
              arriveAt={arriveAt}
              colors={v.colors}
              dr={dr}
              setHover={setHover}
            />

            <DragGhost lay={lay} moving={moving} pointer={pointer} colorOf={v.colorOf} />
          </div>
        </div>
        <NothingMatches lay={lay} />
      </div>
    </div>
  );
}

/** Every card on the board. */
function BoardCards({
  lay,
  added,
  colorOf,
  selected,
  focus,
  flagged,
  arriveAt,
  colors,
  dr,
  setHover,
}: {
  lay: Layout;
  added: string | null;
  colorOf: (c: Card) => string;
  selected: string | null;
  focus: string | null;
  flagged: Map<string, "error" | "warning" | "info">;
  arriveAt: Map<string, number>;
  colors: CardColors;
  dr: BoardDrag;
  setHover: Dispatch<SetStateAction<string | null>>;
}) {
  const groupBy = lay.group;
  const copyKeys = useMemo(() => copyKeysOf(lay), [lay]);
  const on = useCardHandlers(dr, lay, setHover);
  return lay.cards.map((c, ci) => (
    <BoardCard
      key={copyKeys[ci]}
      card={c}
      color={colorOf(c)}
      groupBy={groupBy}
      look={{
        added: c.event.id === added,
        primary: lay.primary.get(c.event.id) === c,
        selected: selected === c.event.id,
        focused: focus === c.event.id,
        lifted: dr.moving?.id === c.event.id,
        problem: flagged.get(c.event.id),
        arrive: arriveOf(lay, c, arriveAt),
      }}
      colors={colors}
      on={on}
    />
  ));
}

/** The cards' pointer handlers, one object for the board's life: they read the current drag state and layout when
 *  called, so the memoised cards don't redraw just because the board did (hovering one card used to redraw all). */
function useCardHandlers(
  dr: BoardDrag,
  lay: Layout,
  setHover: Dispatch<SetStateAction<string | null>>,
): CardHandlers {
  const latest = useRef({ dr, lay });
  useLayoutEffect(() => {
    latest.current = { dr, lay };
  });
  return useMemo(
    () => ({
      onDown: (c, part, e) => cardDown(latest.current.dr, latest.current.lay, c, part, e),
      onMove: (e) => latest.current.dr.onMove(e),
      onUp: (e) => latest.current.dr.onUp(e),
      onHover: (id, on) => setHover((h) => hoverAfter(h, id, on)),
    }),
    [setHover],
  );
}

/** The event the pointer is over, after it enters (`on`) or leaves card `id`. */
const hoverAfter = (h: string | null, id: string, on: boolean) => {
  if (on) return id;
  return h === id ? null : h;
};

/** The arrow being drawn from a card to the pointer. */
const connectingOf = (drag: Drag | null, pointer: Pt | null) =>
  drag?.kind === "connect" && pointer ? { from: drag.id, to: pointer } : null;

/** When a card's arrows arrive (only its primary copy has them). */
const arriveOf = (lay: Layout, c: Card, arriveAt: Map<string, number>) =>
  lay.primary.get(c.event.id) === c ? arriveAt.get(c.event.id) : undefined;

/** The empty spot under the pointer, and a double-click there adding an event. */
function useTrackSlot(lay: Layout, dr: BoardDrag, added: RefObject<string | null>) {
  const { filter, select, edit } = usePick(useTimeline, "filter", "select", "edit");
  const [slot, setSlot] = useState<Slot | null>(null);
  const onTrackDouble = (e: React.MouseEvent) => {
    if ((e.target as HTMLElement).closest("[data-event]")) return;
    const p = dr.trackPos(e);
    const t = columnAt(lay, p.x);
    const lane = laneAt(lay, p.y);
    if (!t || !lane) return;
    const ev = newEvent(filter, lay.group, lane, t.col);
    added.current = ev.id;
    edit((doc) => {
      doc.chapters.find((c) => c.id === t.chapter.id)?.events.push(ev);
    });
    select({ kind: "event", id: ev.id });
    setSlot(null);
  };
  const onHover = (e: RPointerEvent) => {
    const next = (e.target as HTMLElement).closest("[data-event]")
      ? null
      : slotAt(lay, dr.trackPos(e));
    if (next?.key !== slot?.key) setSlot(next);
  };
  return { slot, onTrackDouble, onHover, clearSlot: () => setSlot(null) };
}

function TargetBox({ box }: { box: ReturnType<typeof targetBoxOf> }) {
  if (!box) return null;
  return (
    <div
      className="pointer-events-none absolute rounded-md border-2 border-dashed border-paper/60 bg-paper/5"
      style={{ left: box.x + 1, top: box.y + 2, width: box.w - 2, height: box.h - 4 }}
    />
  );
}

function NothingMatches({ lay }: { lay: Layout }) {
  if (lay.cards.length || !lay.chapters.length) return null;
  return (
    <p
      className="pointer-events-none absolute font-talk text-sm text-taupe"
      style={{ left: LABEL_W + 16, top: HEADER_H + 20 }}
    >
      Nothing matches. Double-click a lane to add an event.
    </p>
  );
}

/** A pointer down on a card: its right edge stretches it, its handle draws an arrow, the rest moves it. */
function cardDown(
  dr: BoardDrag,
  lay: Layout,
  c: Card,
  part: "move" | "resize" | "connect",
  e: RPointerEvent,
) {
  if (part === "resize")
    return dr.begin({ kind: "resize", id: c.event.id, chapter: c.chapter.id, col: c.event.col }, e);
  if (part === "connect") return dr.begin({ kind: "connect", id: c.event.id }, e);
  const r = dr.trackPos(e);
  dr.begin(
    {
      kind: "move",
      id: c.event.id,
      lane: lay.lanes.find((l) => l.key === c.lane.key)!,
      startX: e.clientX,
      startY: e.clientY,
      offX: r.x - c.box.x,
      offY: r.y - c.box.y,
      w: c.box.w,
      h: c.box.h,
      started: false,
    },
    e,
  );
}

/** The header: chapters and their columns. */
const ChapterHeads = memo(function ChapterHeads({ lay }: { lay: Layout }) {
  return (
    <div
      className="sticky top-0 z-20 flex border-b border-ink-line/70 bg-ink"
      style={{ height: HEADER_H }}
    >
      <div className="sticky left-0 z-30 shrink-0 bg-ink" style={{ width: LABEL_W }} />
      <div className="relative shrink-0" style={{ width: lay.width }}>
        {lay.chapters.map((pc) =>
          pc.folded ? (
            <FoldedChapter key={pc.chapter.id} pc={pc} />
          ) : (
            <ChapterHead key={pc.chapter.id} pc={pc} />
          ),
        )}
      </div>
    </div>
  );
});

type PlacedChapter = Layout["chapters"][number];

/** A folded chapter (by hand, or nothing in it matches): a narrow strip with its name on its side. */
function FoldedChapter({ pc }: { pc: PlacedChapter }) {
  const { folded, select, toggleFolded } = usePick(useTimeline, "folded", "select", "toggleFolded");
  const byHand = folded.has(pc.chapter.id);
  return (
    <button
      onClick={() =>
        byHand ? toggleFolded(pc.chapter.id) : select({ kind: "chapter", id: pc.chapter.id })
      }
      title={byHand ? `${pc.chapter.name}: unfold` : `${pc.chapter.name}: nothing here matches`}
      className="board-move absolute inset-y-0 border-l border-ink-line/70 text-taupe hover:bg-ink-2 hover:text-paper"
      style={{ ...at(pc.x), width: pc.w }}
    >
      <span className="absolute left-1/2 top-2 origin-top-left translate-x-[7px] rotate-90 whitespace-nowrap font-sans text-sm">
        {pc.chapter.name}
      </span>
    </button>
  );
}

function ChapterHead({ pc }: { pc: PlacedChapter }) {
  const { selection, select, edit, toggleFolded } = usePick(
    useTimeline,
    "selection",
    "select",
    "edit",
    "toggleFolded",
  );
  const on = selection?.kind === "chapter" && selection.id === pc.chapter.id;
  return (
    <div
      className="board-move group/chapter absolute inset-y-0 border-l border-ink-line/70"
      style={{ ...at(pc.x), width: pc.w }}
    >
      <div
        className="flex items-start gap-1 overflow-hidden px-2 pt-1.5"
        style={{ height: TITLE_H }}
      >
        <button
          data-chapter={pc.chapter.id}
          onClick={() => select({ kind: "chapter", id: pc.chapter.id })}
          className="min-w-0 flex-1 rounded-md text-left"
        >
          <span
            className={cn(
              "block truncate font-sans text-base leading-tight",
              on
                ? "text-paper underline decoration-caramel decoration-2 underline-offset-4"
                : "text-bone hover:text-paper",
            )}
          >
            {pc.chapter.name}
          </span>
          {pc.chapter.when && (
            <span className="block truncate font-talk text-xs text-taupe">{pc.chapter.when}</span>
          )}
        </button>
        <div className="flex opacity-0 transition-opacity group-hover/chapter:opacity-100 [@media(hover:none)]:opacity-100">
          <IconButton
            icon={Plus}
            size="sm"
            label="Add a column at the end"
            onClick={() =>
              edit((d) => {
                d.chapters.find((c) => c.id === pc.chapter.id)?.columns.push("");
              })
            }
          />
          <IconButton
            icon={ChevronsRightLeft}
            size="sm"
            label="Fold chapter (only for you)"
            onClick={() => toggleFolded(pc.chapter.id)}
          />
        </div>
      </div>
      {pc.columns
        .filter((c) => c.w > 0)
        .map((col) => (
          <ColumnHead
            key={col.i}
            chapterId={pc.chapter.id}
            col={col.i}
            label={col.label}
            empty={!pc.chapter.events.some((e) => e.col === col.i)}
            last={pc.chapter.columns.length === 1}
            style={{ left: col.x - pc.x, width: col.w, top: TITLE_H, height: COLS_H }}
          />
        ))}
    </div>
  );
}

/** The lanes' names down the left (click: the character or thread). */
const LaneLabels = memo(function LaneLabels({ lay }: { lay: Layout }) {
  const { selection, select } = usePick(useTimeline, "selection", "select");
  const cat = catIdOf(lay.group);
  const kind = lay.group === "chars" ? "char" : lay.group === "threads" ? "thread" : "item";
  const isOn = (id: string | null) =>
    selection?.kind === kind && selection.id === id && (selection.cat ?? null) === cat;
  return (
    <div
      className="sticky left-0 z-10 shrink-0 border-r border-ink-line/60 bg-ink"
      style={{ width: LABEL_W, height: lay.height }}
    >
      {lay.lanes.map((l) => {
        const on = isOn(l.id);
        return (
          <div
            key={l.key}
            className="board-move board-enter absolute inset-x-0 border-b border-ink-line/40 px-3 pt-2.5"
            style={{ ...at(0, l.y), height: l.h }}
          >
            {l.id && lay.group !== "none" ? (
              <button
                onClick={() => select({ kind, id: l.id!, ...(cat ? { cat } : {}) })}
                className={cn(
                  "max-w-full truncate border-b-2 text-left font-sans text-base leading-6",
                  on ? "text-paper" : "text-bone hover:text-paper",
                )}
                style={{ borderColor: visible(l.color) }}
              >
                {l.name}
              </button>
            ) : (
              <span className="font-sans text-base leading-6 text-taupe">{l.name}</span>
            )}
          </div>
        );
      })}
    </div>
  );
});

/** Chapter and column rules, and the lanes' lines. */
const TrackRules = memo(function TrackRules({ lay }: { lay: Layout }) {
  return (
    <>
      {lay.chapters.map((pc) => (
        <div
          key={pc.chapter.id}
          className={cn(
            "board-move pointer-events-none absolute inset-y-0 border-l border-ink-line/70",
            pc.folded && "bg-ink-2/60",
          )}
          style={{ ...at(pc.x), width: pc.w }}
        >
          {!pc.folded &&
            pc.columns
              .slice(1)
              .filter((c) => c.w > 0)
              .map((c) => (
                <div
                  key={c.i}
                  className="board-move absolute inset-y-0 border-l border-dashed border-ink-line/30"
                  style={at(c.x - pc.x)}
                />
              ))}
        </div>
      ))}
      {lay.lanes.map((l) => (
        <div
          key={l.key}
          className="board-move pointer-events-none absolute inset-x-0 border-b border-ink-line/40"
          style={{ ...at(0, l.y), height: l.h }}
        />
      ))}
    </>
  );
});

/** The empty spot under the pointer: a double-click adds an event there. */
function SlotHint({ slot }: { slot: Slot }) {
  return (
    <div
      key={slot.key}
      className="board-enter pointer-events-none absolute flex items-center justify-center gap-1 overflow-hidden whitespace-nowrap rounded-md border border-dashed border-taupe/50 font-talk text-xs text-taupe transition-[opacity,scale] duration-150"
      style={{ left: slot.x, top: slot.y, width: slot.w, height: slot.h }}
    >
      <Plus className="h-3.5 w-3.5 shrink-0" />
      {slot.w > 120 && "Double-click to add"}
    </div>
  );
}

/** The card being dragged, under the pointer. */
function DragGhost({
  lay,
  moving,
  pointer,
  colorOf,
}: {
  lay: Layout;
  moving: Moving | null;
  pointer: Pt | null;
  colorOf: (c: Card) => string;
}) {
  if (!moving || !pointer) return null;
  const c = lay.cards.find((x) => x.event.id === moving.id && x.lane.key === moving.lane.key);
  if (!c) return null;
  return (
    <div
      className="pointer-events-none absolute z-30 overflow-hidden rounded-md border-[1.5px] border-[color-mix(in_srgb,var(--c)_70%,transparent)] bg-[color-mix(in_srgb,var(--c)_30%,var(--color-ink-3))] shadow-panel"
      style={
        {
          left: pointer.x - moving.offX,
          top: pointer.y - moving.offY,
          width: moving.w,
          height: moving.h,
          "--c": colorOf(c),
          rotate: "-1.5deg",
        } as React.CSSProperties
      }
    >
      <p className="line-clamp-2 px-1.5 pt-1 font-talk text-xs leading-[15px] text-paper">
        {c.event.title || "untitled"}
      </p>
    </div>
  );
}

/** A column's label in the header: click to rename. Hover: add a column after it, or remove it while it's empty. */
function ColumnHead({
  chapterId,
  col,
  label,
  empty,
  last,
  style,
}: {
  chapterId: string;
  col: number;
  label: string;
  empty: boolean;
  last: boolean;
  style: React.CSSProperties;
}) {
  const edit = useTimeline((s) => s.edit);
  const [text, setText] = useState(label);
  useEffect(() => setText(label), [label]);
  const commit = (v: string) =>
    edit((d) => {
      const c = d.chapters.find((x) => x.id === chapterId);
      if (c) c.columns[col] = v;
    }, `col:${chapterId}:${col}`);
  return (
    <div
      className="group/col absolute flex items-center border-l border-dashed border-ink-line/30 first-of-type:border-l-0"
      style={style}
    >
      <input
        value={text}
        onChange={(e) => {
          setText(e.target.value);
          commit(e.target.value);
        }}
        onKeyDown={(e) => e.key === "Enter" && e.currentTarget.blur()}
        placeholder="·"
        aria-label="Column label"
        className="h-full min-w-0 flex-1 bg-transparent px-2 font-talk text-xs text-bone placeholder:text-ink-line hover:placeholder:text-taupe focus:text-paper focus:outline-hidden"
      />
      <div className="flex shrink-0 opacity-0 transition-opacity group-hover/col:opacity-100">
        {empty && !last && (
          <button
            aria-label="Remove this empty column"
            title="Remove this empty column"
            onClick={() =>
              edit((d) => {
                const c = d.chapters.find((x) => x.id === chapterId);
                if (c) removeColumn(c, col);
              })
            }
            className="grid h-5 w-5 place-items-center rounded-md text-taupe hover:text-coral"
          >
            <X className="h-3 w-3" />
          </button>
        )}
        <button
          aria-label="Insert a column after this one"
          title="Insert a column after this one"
          onClick={() =>
            edit((d) => {
              const c = d.chapters.find((x) => x.id === chapterId);
              if (c) insertColumn(c, col + 1);
            })
          }
          className="grid h-5 w-5 place-items-center rounded-md text-taupe hover:text-paper"
        >
          <ChevronsLeftRight className="h-3 w-3" />
        </button>
      </div>
    </div>
  );
}
