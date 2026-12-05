import { Plus } from "lucide-react";
import { memo } from "react";
import { MotionItem, MotionList } from "@game-tools/ui/motion-list";
import { placeAfter, type Box, type Place } from "../../lib/blocks";
import { useSceneUi } from "../../lib/ui";
import { openAdd } from "./acts";
import { ChatBox } from "./ChatBox";
import { ChoiceBox } from "./ChoiceBox";
import { useBox, type BoxCtx, type ListLayout } from "./context";
import { isReact, problemsOf, showsOf } from "./kinds";
import { ReactRow } from "./PhoneParts";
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
  const lay = JSON.stringify(layout);
  return (
    <div className="bx-list relative">
      {boxes.length ? (
        <Slot place={start} />
      ) : (
        <FirstSlot place={start} label={empty ?? "Add the first line"} />
      )}
      <MotionList reset={loaded} slideWhen={c.structure}>
        {boxes.map((b, i) => {
          const prev = boxes[i - 1] ?? null,
            next = boxes[i + 1] ?? null;
          const id = c.ids[b.from - 1] ?? -b.from;
          return (
            <MotionItem
              as="div"
              key={id}
              data-at={b.from}
              enter={id === entering ? "peel" : "drop"}
            >
              <Item
                box={b}
                prev={prev}
                next={next}
                layout={layout}
                k={keyOf(c, b, prev, next, lay)}
              />
              <Slot place={placeAfter(b, layout)} />
            </MotionItem>
          );
        })}
      </MotionList>
    </div>
  );
}

const near = (b: Box | null) =>
  b ? `${b.kind}:${b.from}-${b.to}:${b.kind === "say" ? b.who : ""}` : "";

/** Everything a box shows, as a string: it draws again only when this changes. Choices and chats always draw again
 *  (their own lists then skip what didn't change). */
function keyOf(c: BoxCtx, b: Box, prev: Box | null, next: Box | null, layout: string) {
  const shows = showsOf(c, b);
  if (shows === null) return null;
  const probs = problemsOf(c, b)
    .map((p) => p.severity + p.message + (p.fix?.label ?? ""))
    .join("|");
  return [JSON.stringify(b), near(prev), near(next), layout, probs, shows, c.epoch].join("\u0000");
}

const Item = memo(
  function Item(p: ItemProps & { k: string | null }) {
    return <BoxItem {...p} />;
  },
  (a, b) => a.k !== null && a.k === b.k,
);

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

const samePlace = (a: { place: Place }, b: { place: Place }) =>
  a.place.after === b.place.after &&
  a.place.indent === b.place.indent &&
  a.place.tight === b.place.tight &&
  a.place.level === b.place.level &&
  a.place.chat === b.place.chat;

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
}, samePlace);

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
