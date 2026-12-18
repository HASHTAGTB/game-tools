import { StickyNote } from "lucide-react";
import {
  memo,
  useEffectEvent,
  useLayoutEffect,
  useRef,
  type PointerEvent as RPointerEvent,
} from "react";
import { dropIn } from "@game-tools/ui/flair";
import { at } from "./boardMotion";
import { cn } from "@game-tools/ui/cn";
import type { Card } from "../lib/layout";
import type { GroupBy } from "../lib/types";

/** How a card looks right now. */
type CardLook = {
  /** the user just added this event (it drops in) */
  added: boolean;
  /** the main copy of an event on several lanes (arrows start and end there) */
  primary: boolean;
  selected: boolean;
  /** selected or hovered */
  focused: boolean;
  /** being dragged (the lifted copy follows the pointer) */
  lifted: boolean;
  problem: "error" | "warning" | "info" | undefined;
  /** when its pulse plays (ms), as the other end of a selected event's arrow */
  arrive: number | undefined;
};

/** The lanes' colours (made visible on ink) and the characters' names. */
export type CardColors = {
  threadColor: Map<string, string>;
  charColor: Map<string, string>;
  nameOf: Map<string, string>;
};

/** Shared by every card (stable: the board passes the same object each render). */
export type CardHandlers = {
  /** pointer down on the card (move), its right edge (resize) or its dot (draw an arrow) */
  onDown: (c: Card, part: "move" | "resize" | "connect", e: RPointerEvent) => void;
  onMove: (e: RPointerEvent) => void;
  onUp: (e: RPointerEvent) => void;
  /** the pointer entered (`on`) or left event `id`'s card */
  onHover: (id: string, on: boolean) => void;
};

type Props = {
  card: Card;
  color: string;
  groupBy: GroupBy;
  look: CardLook;
  colors: CardColors;
  on: CardHandlers;
};

function cardClass(c: Card, look: CardLook) {
  const { selected, focused, lifted, arrive } = look;
  return cn(
    "board-move group/card absolute cursor-grab overflow-hidden rounded-md border-[1.5px] text-left active:cursor-grabbing",
    "border-[color-mix(in_srgb,var(--c)_50%,transparent)]",
    selected
      ? "z-10 bg-[color-mix(in_srgb,var(--c)_34%,var(--color-ink-2))] shadow-lift ring-2 ring-paper"
      : cn(
          "bg-[color-mix(in_srgb,var(--c)_20%,var(--color-ink-2))] hover:z-10 hover:border-[color-mix(in_srgb,var(--c)_70%,transparent)] hover:bg-[color-mix(in_srgb,var(--c)_27%,var(--color-ink-2))]",
          focused && "z-10 ring-1 ring-paper/60",
        ),
    c.dim && !selected && "opacity-25",
    lifted && "opacity-30",
    arrive !== undefined && "link-arrive",
  );
}

/** What the lane doesn't already say (the other characters and threads), and what fits: squashed cards (crowded
 *  lane) drop the chips first, then title lines. */
function fitOf(c: Card, groupBy: GroupBy) {
  const { event, box } = c;
  const others = groupBy === "chars" ? event.chars.filter((x) => x !== c.lane.id) : event.chars;
  const dots = groupBy === "threads" ? event.threads.filter((x) => x !== c.lane.id) : event.threads;
  const chips = (others.length > 0 || dots.length > 0) && box.h >= 44;
  const lines = Math.max(1, Math.floor((box.h - 6 - (chips ? 14 : 0)) / 15));
  return { others, dots, chips, lines };
}

/** An event on its lane: its title, the characters and threads the lane doesn't already say, a note mark, and a
 *  problem mark. Drag it to move it, its right edge to span more columns, its dot to draw an arrow. */
/** Same card, colour and look: no redraw (the board redraws on every hover). */
const sameProps = (a: Props, b: Props) =>
  a.card === b.card &&
  a.color === b.color &&
  a.groupBy === b.groupBy &&
  a.colors === b.colors &&
  a.on === b.on &&
  (Object.keys(a.look) as (keyof CardLook)[]).every((k) => a.look[k] === b.look[k]);

export const BoardCard = memo(function BoardCard({
  card: c,
  color,
  groupBy,
  look,
  colors,
  on,
}: Props) {
  const { event, box } = c;
  const { others, dots, chips, lines } = fitOf(c, groupBy);
  // an event just added drops in
  const self = useRef<HTMLDivElement>(null);
  const dropInIfAdded = useEffectEvent(() => {
    if (look.added && self.current) dropIn(self.current);
  });
  useLayoutEffect(() => dropInIfAdded(), []);
  const part = (p: "resize" | "connect") => ({
    onPointerDown: (e: RPointerEvent) => on.onDown(c, p, e),
    onPointerMove: on.onMove,
    onPointerUp: on.onUp,
  });
  const low = box.h < 30;
  return (
    <div
      ref={self}
      data-event={event.id}
      data-primary={look.primary || undefined}
      onPointerDown={(e) => on.onDown(c, "move", e)}
      onPointerMove={on.onMove}
      onPointerUp={on.onUp}
      onPointerEnter={() => on.onHover(event.id, true)}
      onPointerLeave={() => on.onHover(event.id, false)}
      title={tooltipOf(c)}
      className={cardClass(c, look)}
      style={
        {
          ...at(box.x, box.y),
          width: box.w,
          height: box.h,
          "--c": color,
          "--d": `${look.arrive ?? 0}ms`,
        } as React.CSSProperties
      }
    >
      <p
        className={cn(
          "overflow-hidden px-1.5 font-talk text-xs leading-[15px] text-paper",
          low ? "pt-0.5" : "pt-1",
          event.note && "pr-5",
        )}
        // oxlint-disable-next-line typescript/no-deprecated -- line-clamp still needs -webkit-box-orient
        style={{ display: "-webkit-box", WebkitBoxOrient: "vertical", WebkitLineClamp: lines }}
      >
        {event.title || <span className="italic text-taupe">untitled</span>}
      </p>
      {chips && <CardChips dots={dots} others={others} colors={colors} />}
      {event.note && (
        <StickyNote
          className={cn("absolute right-1 h-3 w-3 text-taupe", low ? "top-0.5" : "top-1")}
        />
      )}
      {look.problem && <ProblemMark problem={look.problem} />}
      <div className="absolute inset-y-0 right-0 w-1.5 cursor-ew-resize" {...part("resize")} />
      <div
        title="Drag onto another event to draw an arrow"
        className="absolute right-2 top-1/2 h-3 w-3 -translate-y-1/2 cursor-crosshair rounded-full border-2 border-paper bg-ink opacity-0 transition-opacity group-hover/card:opacity-100"
        {...part("connect")}
      />
    </div>
  );
}, sameProps);

function ProblemMark({ problem }: { problem: "error" | "warning" | "info" }) {
  return (
    <span
      className={cn(
        "absolute bottom-1 right-1 h-2 w-2 rotate-45",
        problem === "error" ? "bg-coral" : "bg-butter",
      )}
      title="See Checks"
    />
  );
}

/** The card's tooltip: its title and its note. */
const tooltipOf = (c: Card) =>
  [c.event.title || "(untitled)", c.event.note].filter(Boolean).join("\n\n");

/** A card's thread dots and character names. */
function CardChips({
  dots,
  others,
  colors,
}: {
  dots: string[];
  others: string[];
  colors: CardColors;
}) {
  return (
    <div className="absolute inset-x-1.5 bottom-1 flex items-center gap-1 overflow-hidden whitespace-nowrap">
      {dots.map((t) => (
        <span
          key={t}
          className="h-1.5 w-3 shrink-0 rounded-full"
          style={{ background: colors.threadColor.get(t) }}
        />
      ))}
      {others.map((x) => (
        <span
          key={x}
          className="font-sans text-xs leading-none"
          style={{ color: colors.charColor.get(x) }}
        >
          {colors.nameOf.get(x) ?? x}
        </span>
      ))}
    </div>
  );
}

/** Every copy of an event's card on the board (an event shared by lanes shows once per lane). */
export const cardsOf = (id: string) =>
  document.querySelectorAll<HTMLElement>(`[data-event="${CSS.escape(id)}"]`);
