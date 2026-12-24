import { Component, type ReactNode, type RefObject } from "react";
import { calm } from "@game-tools/ui/flair";

/** The motion of a list of boxes: the same moves as a MotionList (@game-tools/ui/motion-list: a new box drops in or
 *  peels out of the one above, a deleted one crumples, the others slide), made for hundreds of items. Motion measures
 *  and moves every item in JavaScript, on every frame, also the ones far off screen: with a long scene that took
 *  longer than the animation. Here only what's on screen is animated, by the browser itself (Web Animations).
 *
 *  The items are its children with `data-item` (their lasting name). They move on `transform`, added up: `lift`
 *  (flair.ts) has `translate` and `scale`. */

type Props = {
  root: RefObject<HTMLDivElement | null>;
  /** The items slide, come and go only when this changes (not while a line you type in wraps). */
  slideWhen: string;
  /** When it changes the whole list is replaced: nothing moves. */
  reset: number;
  /** The new item that peels out of the one above it (the others drop in). */
  peel: number | null;
  /** The items' names, in order. */
  ids: number[];
  /** You were in an item that's gone (undone): this one is next to it. */
  onLeft: (item: HTMLElement) => void;
  children: ReactNode;
};

type Before = {
  /** where each item was in the list */ tops: Map<HTMLElement, number>;
  /** the item before the one you were in, if that one leaves */ caretTo: HTMLElement | null;
  leaving: { ghost: HTMLElement; top: number; left: number; width: number; height: number }[];
};
type Slide = { a: Animation; from: number };

export class ListMotion extends Component<Props> {
  slides = new WeakMap<HTMLElement, Slide>();

  items() {
    return [...(this.props.root.current?.children ?? [])].filter(
      (el): el is HTMLElement => el instanceof HTMLElement && el.dataset.item !== undefined,
    );
  }

  /** Whether an item at `top` is on screen (a bit around it counts: the page may scroll to the caret). */
  screen() {
    const y = this.props.root.current!.getBoundingClientRect().top;
    return (top: number, height: number) =>
      y + top + height > -MARGIN && y + top < innerHeight + MARGIN;
  }

  // the page as it still is, just before React changes it
  getSnapshotBeforeUpdate(was: Props): Before | null {
    const { slideWhen, reset, ids } = this.props;
    if (was.slideWhen === slideWhen || was.reset !== reset) return null;
    holdScroll(this.props.root.current!);
    const seen = this.screen(),
      stay = new Set(ids.map(String));
    const stays = (el: HTMLElement) => stay.has(el.dataset.item!);
    const tops: Before["tops"] = new Map(),
      leaving: Before["leaving"] = [];
    const items = this.items();
    for (const el of items) {
      const top = el.offsetTop,
        height = el.offsetHeight;
      tops.set(el, top);
      if (!stays(el) && seen(top, height))
        leaving.push({
          ghost: ghostOf(el),
          top: top + this.offsetNow(el),
          left: el.offsetLeft,
          width: el.offsetWidth,
          height,
        });
    }
    const at = items.findIndex((el) => el.contains(document.activeElement));
    const caretTo =
      at >= 0 && !stays(items[at])
        ? (items.slice(0, at).findLast(stays) ?? items.slice(at).find(stays) ?? null)
        : null;
    return { tops, leaving, caretTo };
  }

  override componentDidUpdate(_: Props, __: unknown, before: Before | null) {
    const root = this.props.root.current;
    if (!before || !root) return;
    if (before.caretTo) this.props.onLeft(before.caretTo);
    if (calm()) return;
    const seen = this.screen();
    // all read first, then all set going: a read in between would lay the page out again each time
    const moves = this.items().map((el) => ({
      el,
      top: el.offsetTop,
      height: el.offsetHeight,
      was: before.tops.get(el),
    }));
    for (const { el, top, height, was } of moves) {
      if (was !== undefined) this.slide(el, was, top, (y) => seen(y, height));
      else if (seen(top, height)) come(el, el.dataset.item === String(this.props.peel));
    }
    for (const l of before.leaving) crumple(root, l);
  }

  /** From where it was (on its way there, maybe) to its place, if any of that is on screen. */
  slide(el: HTMLElement, was: number, top: number, seen: (top: number) => boolean) {
    if (was === top) return;
    const from = was + this.offsetNow(el) - top;
    this.slides.get(el)?.a.cancel();
    this.slides.delete(el);
    if (!seen(top) && !seen(top + from)) return;
    const a = el.animate(
      { transform: [`translateY(${from}px)`, "translateY(0)"] },
      { duration: SLIDE_MS, easing: SLIDE, composite: "add" },
    );
    this.slides.set(el, { a, from });
  }

  /** How far from its place an item still is (it's sliding there). */
  offsetNow(el: HTMLElement) {
    const s = this.slides.get(el);
    const done = s?.a.playState === "running" ? s.a.effect?.getComputedTiming().progress : null;
    return s && typeof done === "number" ? s.from * (1 - done) : 0;
  }

  override render() {
    return (
      <div ref={this.props.root} className="bx-list relative">
        {this.props.children}
      </div>
    );
  }
}

const MARGIN = 200;

/** Boxes come and go: the page stays scrolled where it is. The browser would shift it to make up for what's gone
 *  above (scroll anchoring), and the boxes would jump before they slide. */
function holdScroll(list: HTMLElement) {
  const page = list.closest<HTMLElement>(".bx-page");
  if (!page) return;
  page.style.overflowAnchor = "none";
  requestAnimationFrame(() =>
    requestAnimationFrame(() => {
      page.style.overflowAnchor = "";
    }),
  );
}

/** `spring.snappy` (@game-tools/ui/motion), what a MotionList slides with, as a CSS easing. */
const SLIDE_MS = 420;
const SLIDE = (() => {
  const w = (2 * Math.PI) / (0.2 * 1.2), // visualDuration 0.2
    z = 1 - 0.15, // bounce 0.15
    wd = w * Math.sqrt(1 - z * z);
  const at = (t: number) =>
    1 - Math.exp(-z * w * t) * (Math.cos(wd * t) + ((z * w) / wd) * Math.sin(wd * t));
  const steps = Array.from({ length: 41 }, (_, i) => at((i / 40) * (SLIDE_MS / 1000)).toFixed(4));
  return `linear(${steps.slice(0, -1).join()}, 1)`;
})();

/** Drop in, or peel out of the item above (`listItem` and `listPeel` in @game-tools/ui/motion). */
function come(el: HTMLElement, peel: boolean) {
  if (peel) {
    el.animate(
      {
        opacity: [0.3, 1],
        transform: ["translateY(-70%) scale(0.96)", "translateY(0) scale(1)"],
        transformOrigin: ["0 0", "0 0"],
      },
      { duration: 420, easing: "cubic-bezier(.3, 1.35, .45, 1)" },
    );
    return;
  }
  el.animate({ opacity: [0, 1] }, { duration: 250, easing: "ease-out" });
  el.animate(
    {
      transform: [
        "translateY(-22px) scaleY(1)",
        "translateY(3px) scaleY(0.95)",
        "translateY(-1px) scaleY(1.02)",
        "translateY(0) scaleY(1)",
      ],
      offset: [0, 0.65, 0.82, 1],
      easing: "ease-out",
    },
    { duration: 520 },
  );
}

/** A picture of an item for while it leaves (React takes the item itself away at once). */
function ghostOf(el: HTMLElement) {
  const ghost = el.cloneNode(true) as HTMLElement;
  for (const x of [ghost, ...ghost.querySelectorAll<HTMLElement>("*")])
    for (const a of [
      "id",
      "data-item",
      "data-at",
      "data-line",
      "data-from",
      "data-to",
      "data-text",
    ])
      x.removeAttribute(a);
  ghost.inert = true;
  ghost.ariaHidden = "true";
  return ghost;
}

function crumple(root: HTMLElement, { ghost, ...at }: Before["leaving"][number]) {
  Object.assign(ghost.style, {
    position: "absolute",
    pointerEvents: "none",
    top: `${at.top}px`,
    left: `${at.left}px`,
    width: `${at.width}px`,
    height: `${at.height}px`,
  });
  root.append(ghost);
  const a = ghost.animate(
    {
      opacity: [1, 0],
      transform: ["scaleX(1) scaleY(1) rotate(0)", "scaleX(0.4) scaleY(0.2) rotate(-6deg)"],
      filter: ["blur(0)", "blur(3px)"],
    },
    { duration: 320, easing: "ease-in", fill: "forwards" },
  );
  for (const e of ["finish", "cancel"]) a.addEventListener(e, () => ghost.remove());
}
