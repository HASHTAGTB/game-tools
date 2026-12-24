import { Plus } from "lucide-react";
import { Fragment, memo, useLayoutEffect, useRef, type ReactElement } from "react";
import { placeAfter, type Box, type Place } from "../../lib/blocks";
import { focusLine, useSceneUi } from "../../lib/ui";
import { openAdd } from "./acts";
import { ChatBox } from "./ChatBox";
import { ChoiceBox } from "./ChoiceBox";
import { useBox, type BoxCtx, type ListLayout } from "./context";
import { isReact, problemsOf, showsOf } from "./kinds";
import { ReactRow } from "./PhoneParts";
import { ListMotion } from "./ListMotion";
import { NoteBox, RawBox } from "./NoteBox";
import { SayBox } from "./SayBox";
import { StageCard } from "./StageCard";

/** A list of boxes with a slot before, between and after them. `start`: where a box at the very top goes;
 *  `layout`: where one goes after a box. */
/** A new box drops in (or peels out of the one above, when Enter split it), a deleted one crumples, and the boxes
 *  around slide: when boxes come, go or move anywhere in the scene, not while a line you type in wraps. Boxes are
 *  keyed by their first line's lasting name, so a box keeps its place (and its motion) while lines above change.
 *  When the whole script is replaced (another scene, a reload) the old boxes just go: only the cascade plays. */
export function List({
  boxes,
  start,
  layout,
  empty,
}: {
  boxes: Box[];
  start: Place;
  layout: ListLayout;
  empty?: string;
}) {
  const c = useBox();
  const entering = useSceneUi((s) => s.entering);
  const loaded = useSceneUi((s) => s.loaded);
  const rows = useRows(c, boxes, layout);
  const first = useKeptPlace(start);
  const list = useRef<HTMLDivElement>(null);
  useLayoutEffect(() => renumber(list.current!, rows));
  return (
    <ListMotion
      root={list}
      slideWhen={c.structure}
      reset={loaded}
      peel={entering}
      ids={rows.map((r) => r.id)}
      onLeft={caretInto}
    >
      {boxes.length ? (
        <Slot place={first} />
      ) : (
        <FirstSlot place={start} label={empty ?? "Add the first line"} />
      )}
      <Fragment key={loaded}>{rows.map((r) => r.el)}</Fragment>
    </ListMotion>
  );
}

/** The box you were in went (an undo): the caret goes to the one next to it, unless the edit says where. */
function caretInto(item: HTMLElement) {
  if (!useSceneUi.getState().focus) focusLine(+item.dataset.at!, "end");
}

// ---------------------------------------------------------------- rows

/* One Enter moves every line below it, and boxes know their lines. So that they don't all draw again for it, a box
   that only moved keeps its object (and its slot's place), with the new line numbers written into it: handlers read
   them when they run. */

type Row = {
  id: number;
  box: Box;
  place: Place;
  /** everything it shows (see `keyOf`) */
  k: string | null;
  /** its item: the same element as long as `k` is the same, so React passes it over */
  el: ReactElement;
};

/** The kinds that keep their object. The others show lines of their own (or draw lists that do): always as parsed. */
const KEPT: ReadonlySet<Box["kind"]> = new Set(["say", "stmt", "note"]);

function useRows(c: BoxCtx, boxes: Box[], layout: ListLayout) {
  const was = useRef<ReadonlyMap<number, Row>>(new Map());
  const lay = JSON.stringify(layout);
  const ids = boxes.map((b) => c.ids[b.from - 1] ?? -b.from);
  const kept = boxes.map((b, i) => {
    const old = was.current.get(ids[i])?.box;
    return old && old.kind === b.kind && KEPT.has(b.kind) ? Object.assign(old, b) : b;
  });
  const near = (i: number) => {
    const b = kept[i];
    if (!b) return "";
    const at = KEPT.has(b.kind) ? ids[i] : `${b.from}-${b.to}`;
    return `${b.kind}:${at}:${b.kind === "say" ? b.who : ""}`;
  };
  const rows = new Map<number, Row>();
  kept.forEach((box, i) => {
    const id = ids[i],
      old = was.current.get(id);
    const after = placeAfter(box, layout);
    const place = old && samePlace(old.place, after) ? Object.assign(old.place, after) : after;
    const k = keyOf(c, box, id, layout.chat, [near(i - 1), near(i + 1), lay]);
    const same = old && k !== null && old.k === k && old.place === place;
    const el = same ? (
      old.el
    ) : (
      <div key={id} data-motion-item data-item={id} data-at={box.from}>
        <BoxItem box={box} prev={kept[i - 1] ?? null} next={kept[i + 1] ?? null} layout={layout} />
        <Slot place={place} />
      </div>
    );
    rows.set(id, { id, box, place, k, el });
  });
  was.current = rows;
  return [...rows.values()];
}

/** The place at the top of the list, kept the same way. */
function useKeptPlace(place: Place) {
  const was = useRef(place);
  if (samePlace(was.current, place)) Object.assign(was.current, place);
  else was.current = place;
  return was.current;
}

/** The boxes that only moved weren't drawn again: their line numbers on the page (`data-at`, `data-line` …). */
function renumber(list: HTMLElement, rows: Row[]) {
  const from = new Map(rows.map((r) => [String(r.id), r.box]));
  for (const item of list.children) {
    if (!(item instanceof HTMLElement)) continue;
    const b = from.get(item.dataset.item ?? "");
    if (!b || item.dataset.at === String(b.from)) continue;
    item.dataset.at = String(b.from);
    const box = item.querySelector<HTMLElement>("[data-line]");
    if (!box) continue;
    box.dataset.line = box.dataset.from = String(b.from);
    box.dataset.to = String(b.to);
  }
}

/** Everything a box shows, as a string: it draws again only when this changes. Choices and chats always draw again
 *  (their own lists then skip what didn't change). Its line numbers only count where they're drawn with it: in a
 *  chat, with a fix button, in an open card. */
function keyOf(c: BoxCtx, b: Box, id: number, chat: boolean, around: string[]) {
  const shows = showsOf(c, b);
  if (shows === null) return null;
  // a problem's fix button knows its line
  const list = problemsOf(c, b);
  const fixes = list.some((p) => p.fix);
  const probs = list
    .map((p) => `${p.severity}${p.message}${p.fix ? `${p.line}${p.fix.label}` : ""}`)
    .join("|");
  const lines = !KEPT.has(b.kind) || fixes || chat || useSceneUi.getState().openCard === id;
  const text = JSON.stringify(lines ? b : { ...b, from: 0, to: b.to - b.from });
  return [text, ...around, probs, shows, c.epoch].join("\u0000");
}

type ItemProps = { box: Box; prev: Box | null; next: Box | null; layout: ListLayout };

export function BoxItem(p: ItemProps) {
  switch (p.box.kind) {
    case "say":
      return <SayBox {...p} box={p.box} />;
    case "stmt":
      return isReact(p.box) && p.layout.chat ? (
        <ReactRow {...p} box={p.box} />
      ) : (
        <StageCard {...p} box={p.box} />
      );
    case "note":
      return <NoteBox {...p} box={p.box} />;
    case "raw":
      return <RawBox {...p} box={p.box} />;
    case "menu":
      return <ChoiceBox {...p} box={p.box} />;
    case "chat":
      return <ChatBox {...p} box={p.box} />;
  }
}

// ---------------------------------------------------------------- slots

/** The same but for the line, which is read when it's needed (see `useRows`). */
const samePlace = (a: Place, b: Place) =>
  a.indent === b.indent && a.tight === b.tight && a.level === b.level && a.chat === b.chat;

const Slot = memo(function Slot({ place }: { place: Place }) {
  const open = useSceneUi(
    (s) =>
      s.menu?.kind === "add" &&
      !s.menu.replace &&
      s.menu.place.after === place.after &&
      s.menu.place.indent === place.indent,
  );
  return (
    <button
      type="button"
      className="bx-slot"
      aria-label="Add here"
      title="Add here"
      data-open={open || undefined}
      onClick={(e) => openAdd(e.currentTarget, place)}
    >
      <span className="bx-slot-plus">
        <Plus className="h-3.5 w-3.5" strokeWidth={3} />
      </span>
    </button>
  );
});

function FirstSlot({ place, label }: { place: Place; label: string }) {
  const open = useSceneUi(
    (s) =>
      s.menu?.kind === "add" &&
      s.menu.place.after === place.after &&
      s.menu.place.indent === place.indent,
  );
  return (
    <div className="py-1.5">
      <button
        type="button"
        className="bx-first"
        data-open={open || undefined}
        onClick={(e) => openAdd(e.currentTarget, place)}
      >
        <Plus className="h-4 w-4" strokeWidth={2.5} />
        {label}
      </button>
    </div>
  );
}
