import { Braces, ChevronDown, ChevronUp, LayoutList, Trash2 } from "lucide-react";
import { useEffect, useRef, useState, type ReactNode } from "react";
import { IconButton } from "@game-tools/ui/icon-button";
import { BoxActs } from "@/shared/ui/box-acts";
import { placeAfter, type Box, type Place } from "../../lib/blocks";
import type { Problem } from "../../lib/checks";
import { removeBox, swapBoxes } from "../../lib/ops";
import { focusLine, markRaw, useSceneUi } from "../../lib/ui";
import { BoxProblems } from "../problems";
import { useBox, type ListLayout } from "./context";
import { nounOf } from "./kinds";
import { liftAt, shownAs } from "./motion";

/** What every box offers around itself: the Add menu at its slots, moving and deleting it, the hover icons and its
 *  problems. Kept apart from List.tsx so the boxes don't import the list that draws them. */

// ---------------------------------------------------------------- adding

export function openAdd(anchor: Element, place: Place, replace?: Box) {
  useSceneUi.setState({
    menu: { kind: "add", anchor, place, replace, level: place.level, chat: place.chat },
  });
}

/** The Add menu at the slot after `b`, or in place of an empty `b`. */
export const addAfter = (anchor: Element, b: Box, layout: ListLayout) =>
  openAdd(anchor, placeAfter(b, layout));
export const addInstead = (anchor: Element, b: Box, layout: ListLayout) =>
  openAdd(anchor, placeAfter(b, layout), b);

// ---------------------------------------------------------------- moving, deleting

/** Boxes that can swap places: neighbours in a list, neither a choice (a choice's routes hang on its place). */
const movable = (a: Box | null, b: Box | null): a is Box =>
  !!a && !!b && a.kind !== "menu" && b.kind !== "menu";

export function useMoves(box: Box, prev: Box | null, next: Box | null) {
  const { view } = useBox();
  /** where `a` starts once it's below `b` */
  const below = (a: Box, b: Box) => a.from + (b.to - b.from + 1) + (b.from - a.to - 1);
  // the moved box lifts while its list slides both to their new places (the lines keep their names, see swapBoxes)
  const up = movable(prev, box)
    ? () => {
        liftAt(box.from);
        swapBoxes(view, prev, box);
        focusLine(prev.from);
      }
    : null;
  const down = movable(next, box)
    ? () => {
        liftAt(box.from);
        swapBoxes(view, box, next);
        focusLine(below(box, next));
      }
    : null;
  // it crumples on its own once it's gone from the list
  const remove = () => {
    markRaw(view, box.from, false);
    const n = removeBox(view, box);
    focusLine(prev ? prev.from : n);
  };
  return { up, down, remove };
}

/** Show a box as Ren'Py, or a box shown so as the editor draws it again (session only, the file doesn't change). */
function RawToggle({ box }: { box: Box }) {
  const { view } = useBox();
  const back = box.kind === "raw" ? box.as : null;
  if (box.kind === "raw" && !back) return null;
  const flip = () => {
    shownAs(box.from, !back); // takes the box as it is now, plays once it's drawn again
    markRaw(view, box.from, !back);
    useSceneUi.setState({ openCard: null });
    focusLine(box.from, "end");
  };
  return back ? (
    <IconButton icon={LayoutList} size="sm" label={`Show as ${nounOf(back)}`} onClick={flip} />
  ) : (
    <IconButton icon={Braces} size="sm" label="Edit as Ren'Py" onClick={flip} />
  );
}

type ActsProps = { box: Box; prev: Box | null; next: Box | null; children?: ReactNode };

/** The icons that show on hover (built the first time the box is hovered or focused). */
export function Acts(p: ActsProps) {
  const ref = useRef<HTMLDivElement>(null);
  const [hot, setHot] = useState(false);
  useEffect(() => {
    const box = ref.current?.parentElement;
    if (hot || !box) return;
    const on = () => setHot(true);
    if (box.matches(":hover, :focus-within")) return on();
    box.addEventListener("pointerenter", on);
    box.addEventListener("focusin", on);
    return () => {
      box.removeEventListener("pointerenter", on);
      box.removeEventListener("focusin", on);
    };
  }, [hot]);
  return <BoxActs ref={ref}>{hot && <ActsRow {...p} />}</BoxActs>;
}

function ActsRow({ box, prev, next, children }: ActsProps) {
  const { up, down, remove } = useMoves(box, prev, next);
  return (
    <>
      {children}
      <RawToggle box={box} />
      <IconButton
        icon={ChevronUp}
        size="sm"
        label="Move up"
        kbd="Alt+↑"
        disabled={!up}
        onClick={() => up?.()}
      />
      <IconButton
        icon={ChevronDown}
        size="sm"
        label="Move down"
        kbd="Alt+↓"
        disabled={!down}
        onClick={() => down?.()}
      />
      <IconButton icon={Trash2} size="sm" tone="danger" label="Delete" onClick={remove} />
    </>
  );
}

// ---------------------------------------------------------------- problems

/** A box's problems under it. */
export function Problems({ list }: { list: Problem[] }) {
  return <BoxProblems list={list} view={useBox().view} />;
}
