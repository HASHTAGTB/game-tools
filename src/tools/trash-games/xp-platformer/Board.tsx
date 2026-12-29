import { useCallback, useEffect, useEffectEvent, useMemo, useRef, useState } from "react";
import { flushSync } from "react-dom";
import { usePick } from "@/shared/lib/usePick";
import { useTrash, type Open } from "../state";
import { isThing, linkTo, putDown, stampSpot } from "./actions";
import {
  gridOf,
  sightFrom,
  useGameCode,
  wayTo,
  type Catalog,
  type Problem,
  type Sight,
  type Way,
} from "./game";
import { isIcon, snap, type Ding, type Files, type Level } from "./level";
import { holeAt, moveBorder, moveEnd, moveThings, settle } from "./moves";
import { paint, pickedWindow, RIDE, type Scene } from "./paint";
import { fitCanvas, Strip } from "./Strip";
import {
  clampView,
  dingBox,
  fileBox,
  hitAt,
  inBox,
  overlap,
  spanOf,
  useBoard,
  xSpot,
  type Box,
  type Hit,
  type Stamp,
  type View,
} from "./view";

/** The level to build on: click selects, dragging moves, the wheel scrolls, right-click gets Clippy. Everything is
 *  painted on one canvas (paint.ts); what a press means is decided by what's under it (`hitAt`). */

type Drag =
  | { kind: "pan"; sx: number; sy: number; view: View }
  | { kind: "marquee"; x: number; y: number; add: readonly string[] }
  | { kind: "link"; from: Ding; x: number; y: number }
  /** Something of the level moves: `move` says how it is once the pointer went dx, dy (level px) from the press. */
  | {
      kind: "edit";
      x: number;
      y: number;
      key: string;
      move: (l: Level, dx: number, dy: number) => void;
    };

let drags = 0;

/** What dragging this does to the level, from how it is at the press. */
function moverOf(
  hit: Exclude<Hit, { kind: "x" }>,
  { level: l, room }: Open,
  c: Catalog,
  selection: readonly string[],
) {
  switch (hit.kind) {
    case "end":
      return (n: Level, dx: number) => moveEnd(n, l, l.ende + snap(dx), room, c);
    case "world":
      return (n: Level, dx: number) => moveBorder(n, hit.i, l.welten[hit.i][0] + dx, room);
    case "hole": {
      const [from, to] = l.loecher[hit.i];
      return (n: Level, dx: number) => {
        const a = hit.part === "to" ? from : snap(from + dx),
          b = hit.part === "from" ? to : hit.part === "all" ? a + to - from : snap(to + dx);
        const next = holeAt([a, b], l, room, hit.part === "all");
        if (next[1] - next[0] >= 60) n.loecher[hit.i] = next;
      };
    }
    default: {
      const held = [...l.dinge, ...l.dateien].find((t) => t.id === hit.id)!;
      return (n: Level, dx: number, dy: number) => {
        // the held thing lands on the grid, the others keep their distance to it
        const by = snap(held.x + dx) - held.x,
          up = snap(held.hoch - dy) - held.hoch;
        moveThings(n, l, selection, { by, up, how: settle }, c, room);
      };
    }
  }
}

const selOf = (hit: Hit) =>
  hit.kind === "thing" || hit.kind === "x"
    ? hit.id
    : hit.kind === "hole" || hit.kind === "world"
      ? `${hit.kind}:${hit.i}`
      : hit.kind;

const cursorOf = (hit: Hit | null) =>
  !hit
    ? "default"
    : hit.kind === "x"
      ? "crosshair"
      : hit.kind === "thing"
        ? "move"
        : hit.kind === "hole" && hit.part === "all"
          ? "grab"
          : "ew-resize";

/** What a drag draws on top while it lasts. */
const shownDrag = (drag: Drag | null, at: { x: number; y: number }) => ({
  marquee: drag?.kind === "marquee" ? between(drag, at) : null,
  link: drag?.kind === "link" ? { from: drag.from, ...at } : null,
});

/** The selection after a press on `sel`; with Shift, things are added and taken out one by one. */
function pressed(selection: readonly string[], sel: string, adding: boolean) {
  if (!adding) return selection.includes(sel) ? selection : [sel];
  return selection.includes(sel)
    ? selection.filter((s) => s !== sel)
    : [...selection.filter(isThing), sel];
}

type Ref<T> = React.RefObject<T | null>;

/** Tells the board store how big the box is. The level stays where it is when a side column opens, unless that would
 *  cover what's selected. */
function useSize(box: Ref<HTMLElement>, level: Level, catalog: Catalog) {
  const resized = useEffectEvent((next: { w: number; h: number }) => {
    const { size: old, view: v, set } = useBoard.getState();
    const sel = useTrash.getState().selection;
    const span = sel.length === 1 && next.w < old.w ? spanOf(level, catalog, sel[0]) : null;
    const over = span ? (span[1] - v.x) * v.z + EDGE - next.w : 0;
    // only if it was in sight before
    const by = over > 0 && over < old.w - next.w + EDGE ? over / v.z : 0;
    set({ size: next, view: { ...v, x: v.x + by } });
  });
  useEffect(() => {
    const el = box.current!;
    const seen = new ResizeObserver(() => resized({ w: el.clientWidth, h: el.clientHeight }));
    seen.observe(el);
    return () => seen.disconnect();
  }, [box]);
}

/** This close to the edge (screen px) a drag scrolls the board along. */
const EDGE = 48;

/** What of the level is in sight. It follows the box's size and the level's length. */
function useShown(level: Level) {
  const { view, size, set } = usePick(useBoard, "view", "size", "set");
  const shown = useMemo(() => clampView(view, size, level.ende), [view, size, level.ende]);
  useEffect(() => {
    if (shown.x !== view.x || shown.y !== view.y || shown.z !== view.z) set({ view: shown });
  }, [shown, view, set]);
  return shown;
}

/** What Clippy sees from where he was put, and the way to what the pointer is on. */
function useSight({ id }: Open) {
  const files = useTrash((s) => s.files);
  const { clippy, pointer } = usePick(useBoard, "clippy", "pointer");
  const sight = useMemo(() => {
    try {
      return clippy && sightFrom(files, id, clippy);
    } catch {
      return null; // a level the game can't read: the checks say so
    }
  }, [files, id, clippy]);
  const last = useRef<{ sight: Sight; to: string; x: number; way: Way | null } | null>(null);
  const way = useMemo(() => {
    const known = last.current?.sight === sight ? last.current : null;
    if (!sight || sight.luft || clippy?.held || !pointer) return null;
    // on the way up to his shadow it has to stay where it is
    if (known?.way && inShadow(known.way, pointer)) return known.way;
    const to = targetOf(files, id, sight, pointer);
    if (to === null) {
      last.current = null;
      return null;
    }
    if (known?.to === to && Math.abs(known.x - pointer.x) < 24) return known.way;
    const next = wayTo(to, pointer.x);
    last.current = { sight, to, x: pointer.x, way: next };
    return next;
  }, [sight, clippy?.held, pointer, files, id]);
  return { sight, way, onShadow: !!(way && pointer && inShadow(way, pointer)) };
}

/** Is this point on the shadow at the end of the way? */
function inShadow(way: Way, p: { x: number; hoch: number }) {
  const [x, hoch] = way.punkte.at(-1)!;
  return Math.abs(p.x - x) < 70 && p.hoch > hoch - 6 && p.hoch < hoch + 160;
}

/** Which of the things he can get to is here ("": the taskbar), or null. */
function targetOf(files: Files, id: string, sight: Sight, p: { x: number; hoch: number }) {
  const c = useGameCode.getState().catalog!;
  const source = gridOf(files)[id].quellen[0];
  const level = files.levels.find((l) => l.id === source)!;
  const y = c.BODEN - p.hoch;
  /** Where he sees it: the window he rides is where it took him, and goes on from there. */
  const boxOf = (d: Ding) => {
    const b = dingBox(d, c);
    return d.id === sight.an.replace("^", "") && d.weit
      ? { ...b, x: b.x + sight.hin, w: b.w + d.weit - sight.hin }
      : b;
  };
  const d = level.dinge.findLast((x) => sight.ziele.includes(x.id) && inBox(boxOf(x), p.x, y));
  if (d) return d.id;
  return p.hoch < 40 && sight.boden.some(([a, b]) => p.x > a && p.x < b) ? "" : null;
}

/** He really goes there, and then it's seen from there. */
function useJump(ende: number) {
  const [jump, setJump] = useState<{ way: Way; at: number } | null>(null);
  const way = jump?.way;
  const land = useEffectEvent((w: Way) => {
    const [x, hoch] = w.punkte.at(-1)!;
    useBoard.getState().set({ clippy: { x, hoch, an: w.an, auf: w.auf, held: false } });
    setJump(null);
  });
  const follow = useEffectEvent((x: number) => {
    const { view, size, set } = useBoard.getState();
    const at = (x - view.x) * view.z,
      edge = size.w / 4;
    const over = at < edge ? at - edge : Math.max(0, at - size.w + edge);
    if (over) set({ view: clampView({ ...view, x: view.x + (over * 0.15) / view.z }, size, ende) });
  });
  useEffect(() => {
    if (!way) return;
    if (matchMedia("(prefers-reduced-motion: reduce)").matches) return land(way);
    let at = startOf(way),
      last = 0,
      frame = 0;
    const tick = (now: number) => {
      at += last ? Math.min(6, (now - last) / (1000 / 60)) : 0;
      last = now;
      const i = Math.floor(at),
        there = i >= way.punkte.length - 1;
      // he and the board under him move in one go, in this very frame
      flushSync(() => {
        if (there) return land(way);
        setJump({ way, at: i });
        follow(way.punkte[Math.max(0, i)][0]);
      });
      if (!there) frame = requestAnimationFrame(tick);
    };
    frame = requestAnimationFrame(tick);
    return () => cancelAnimationFrame(frame);
  }, [way]);
  return { jump, go: (w: Way) => setJump({ way: w, at: startOf(w) }) };
}

/** Below 0: a ride comes first, this many pictures long. */
const startOf = (w: Way) => -Math.round((w.punkte[0][0] - w.ab) / RIDE);

/** Scroll along the level, Ctrl zooms, Alt goes up and down. */
function useWheel(canvas: Ref<HTMLCanvasElement>, ende: number) {
  const end = useRef(ende);
  end.current = ende;
  const wheel = useCallback(
    (e: WheelEvent) => {
      e.preventDefault();
      const { view: v, set: put, size: s } = useBoard.getState();
      const r = canvas.current!.getBoundingClientRect();
      const sx = e.clientX - r.left,
        sy = e.clientY - r.top;
      if (e.ctrlKey || e.metaKey) {
        const z = clampView({ ...v, z: v.z * Math.exp(-e.deltaY / 400) }, s, end.current).z;
        // what's under the pointer stays there
        put({ view: { z, x: v.x + sx / v.z - sx / z, y: v.y + sy / v.z - sy / z } });
      } else if (e.altKey) put({ view: { ...v, y: v.y + e.deltaY / v.z } });
      else put({ view: { ...v, x: v.x + (e.deltaX + e.deltaY) / v.z } });
    },
    [canvas],
  );
  useEffect(() => {
    // not React's onWheel: that one can't stop the page from zooming
    const el = canvas.current!;
    el.addEventListener("wheel", wheel, { passive: false });
    return () => el.removeEventListener("wheel", wheel);
  }, [canvas, wheel]);
}

/** Paints the board at once, and what else changes until the next frame together in that one. A change never puts off a
 *  frame that's asked for: while something moves in every one (his jump, a drag at the edge), it would never come. */
function usePainted(canvas: Ref<HTMLCanvasElement>, scene: Scene) {
  const painted = useRef<Scene | null>(null);
  const newest = useRef(scene);
  /** The frame that's asked for, 0: none. */
  const due = useRef(0);
  useEffect(() => {
    newest.current = scene;
    const now = () => {
      const s = (painted.current = newest.current);
      if (!s.size.w || !s.view.z) return;
      const c = canvas.current!;
      paint(c.getContext("2d")!, s, fitCanvas(c, s.size.w, s.size.h));
    };
    // another size doesn't wait: the old picture would be seen stretched, all the while something around the board opens
    if (!due.current || painted.current?.size !== scene.size) now();
    due.current ||= requestAnimationFrame(() => {
      due.current = 0;
      if (painted.current !== newest.current) now();
    });
  });
  useEffect(
    () => () => {
      cancelAnimationFrame(due.current);
      due.current = 0;
    },
    [],
  );
}

/** Everything the pointer does on the board, and what a drag draws meanwhile. */
function usePointer(
  canvas: Ref<HTMLCanvasElement>,
  open: Open,
  catalog: Catalog,
  shown: View,
  clippy: { sight: Sight | null; way: Way | null; onShadow: boolean; go: (w: Way) => void },
) {
  const { level, version } = open;
  const { selection, select, edit } = usePick(useTrash, "selection", "select", "edit");
  const { stamp, set, clippy: put } = usePick(useBoard, "stamp", "set", "clippy");
  const [drag, setDrag] = useState<Drag | null>(null);
  const [at, setAt] = useState({ x: 0, y: 0 });
  const [cursor, setCursor] = useState("default");
  /** Where the pointer was last, on the screen; `moved`: far enough to be a drag. */
  const last = useRef({ clientX: 0, clientY: 0, moved: false });

  /** Where the pointer is: on the canvas (sx, sy) and on the picture (x, y). */
  const where = (e: { clientX: number; clientY: number }) => {
    const r = canvas.current!.getBoundingClientRect();
    const sx = e.clientX - r.left,
      sy = e.clientY - r.top;
    return { sx, sy, x: sx / shown.z + shown.x, y: sy / shown.z + shown.y };
  };
  type Where = ReturnType<typeof where>;
  const inLevel = (p: Where) => ({ x: p.x, hoch: catalog.BODEN - p.y });
  const hold = (p: Where) =>
    set({ clippy: { ...inLevel(p), an: null, auf: "", held: true }, stamp: null });

  const letGo = () => {
    setDrag(null);
    set({ dragging: false });
  };

  /** The left button over nothing special: what's under it is picked up. */
  const press = (e: React.PointerEvent, p: Where) => {
    set({ dragging: true });
    const picked = pickedWindow(level, version, selection);
    const hit = hitAt(level, catalog, shown, p.sx, p.sy, picked);
    setAt(p);
    if (!hit) {
      const add = e.shiftKey ? selection : [];
      select(add);
      return setDrag({ kind: "marquee", x: p.x, y: p.y, add });
    }
    if (hit.kind === "x") return setDrag({ kind: "link", from: picked!, x: p.x, y: p.y });
    const next = pressed(selection, selOf(hit), e.shiftKey && hit.kind === "thing");
    select(next);
    setDrag({
      kind: "edit",
      x: p.x,
      y: p.y,
      key: `drag${++drags}`,
      move: moverOf(hit, open, catalog, next),
    });
  };

  const down = (e: React.PointerEvent) => {
    if (document.activeElement instanceof HTMLElement) document.activeElement.blur();
    const p = where(e);
    last.current = { clientX: e.clientX, clientY: e.clientY, moved: false };
    if (e.button === 2) return put?.held ? set({ clippy: null }) : hold(p);
    canvas.current!.setPointerCapture(e.pointerId);
    if (e.button === 1) return setDrag({ kind: "pan", sx: p.sx, sy: p.sy, view: shown });
    if (e.button || stamp) return; // a stamp is put down when the button comes up
    const { sight, way, onShadow, go } = clippy;
    if (put?.held) {
      // over a hole there's nothing to put him on
      if (sight && !sight.luft)
        set({
          clippy: { x: sight.x, hoch: sight.hoch, an: sight.an, auf: sight.auf, held: false },
        });
    } else if (way && onShadow) go(way);
    else press(e, p);
  };

  /** What the drag does with the pointer here. */
  const dragTo = (d: Drag, p: Where) => {
    if (d.kind === "pan")
      return set({
        view: {
          ...d.view,
          x: d.view.x - (p.sx - d.sx) / shown.z,
          y: d.view.y - (p.sy - d.sy) / shown.z,
        },
      });
    setAt(p);
    if (d.kind === "marquee") {
      const inside = thingsIn(level, catalog, between(d, p));
      return select([...new Set([...d.add, ...inside])]);
    }
    // a click that shakes a little isn't a drag
    if (Math.hypot(p.x - d.x, p.y - d.y) * shown.z > 3) last.current.moved = true;
    if (d.kind === "edit" && last.current.moved)
      edit((l) => d.move(l, p.x - d.x, p.y - d.y), d.key);
  };

  const move = (e: React.PointerEvent) => {
    const p = where(e);
    last.current = { ...last.current, clientX: e.clientX, clientY: e.clientY };
    set({ pointer: inLevel(p) });
    if (drag) return dragTo(drag, p);
    if (put?.held) return hold(p);
    const hit = hitAt(level, catalog, shown, p.sx, p.sy, pickedWindow(level, version, selection));
    setCursor(stamp ? "copy" : cursorOf(hit));
  };

  const up = (e: React.PointerEvent) => {
    const p = where(e);
    if (stamp && e.button === 0) {
      putDown(stamp, inLevel(p), open);
      if (!e.shiftKey) set({ stamp: null });
    }
    if (drag?.kind === "link") endLink(level, catalog, drag.from.id, p);
    letGo();
  };

  /** Held at the edge, a drag scrolls on, so what's dragged (the level's end, say) never leaves the screen. */
  const roll = useEffectEvent((seconds: number) => {
    const p = where(last.current);
    const { size } = useBoard.getState();
    const over = p.sx < EDGE ? p.sx - EDGE : Math.max(0, p.sx - size.w + EDGE);
    if (!drag || !over || !last.current.moved) return;
    // the further out, the faster
    const by = (Math.max(-1, Math.min(1, over / EDGE)) * 1100 * seconds) / shown.z;
    set({ view: { ...shown, x: shown.x + by } });
    dragTo(drag, { ...p, x: p.x + by });
  });
  const rolls = !!drag && drag.kind !== "pan";
  useEffect(() => {
    if (!rolls) return;
    let last = performance.now();
    let frame = requestAnimationFrame(function tick(now) {
      roll(Math.max(0, Math.min(0.05, (now - last) / 1000)));
      last = now;
      frame = requestAnimationFrame(tick);
    });
    return () => cancelAnimationFrame(frame);
  }, [rolls]);

  return {
    drawn: shownDrag(drag, at),
    cursor: put?.held ? "grabbing" : clippy.onShadow ? "pointer" : cursor,
    handlers: {
      onPointerDown: down,
      onPointerMove: move,
      onPointerUp: up,
      onPointerCancel: letGo,
      onPointerLeave: () => set({ pointer: null }),
      onContextMenu: (e: React.MouseEvent) => e.preventDefault(),
    },
  };
}

/** What's about to be put down, at the pointer. */
const ghostOf = (stamp: Stamp | null, p: { x: number; hoch: number } | null, open: Open) =>
  stamp && p ? { stamp, ...stampSpot(stamp, p.x, p.hoch, open) } : null;

/** While he's on his way, nothing else of what he sees shows. */
const NOTHING = { sight: null, way: null, onShadow: false };

export function Board({ open, problems }: { open: Open; problems: Problem[] }) {
  const { level, version, room } = open;
  const catalog = useGameCode((s) => s.catalog)!;
  const pictures = useGameCode((s) => s.pictures);
  const selection = useTrash((s) => s.selection);
  const { size, stamp, pointer } = usePick(useBoard, "size", "stamp", "pointer");
  const box = useRef<HTMLDivElement>(null);
  const canvas = useRef<HTMLCanvasElement>(null);

  useSize(box, level, catalog);
  const shown = useShown(level);
  const look = useSight(open);
  const { jump, go } = useJump(level.ende);
  useWheel(canvas, level.ende);
  const { drawn, cursor, handlers } = usePointer(canvas, open, catalog, shown, { ...look, go });

  const scene: Scene = {
    level,
    catalog,
    version,
    room,
    pictures,
    view: shown,
    size,
    selection,
    problems,
    ...(jump ? NOTHING : look),
    jump,
    ghost: ghostOf(stamp, pointer, open),
    ...drawn,
  };
  usePainted(canvas, scene);

  return (
    <>
      <div ref={box} className="relative min-h-0 flex-1 overflow-hidden">
        <canvas
          ref={canvas}
          aria-label="The level"
          className="absolute inset-0 h-full w-full touch-none select-none"
          style={{ cursor }}
          {...handlers}
        />
      </div>
      <Strip open={open} view={shown} sight={scene.sight} />
    </>
  );
}

const between = (a: { x: number; y: number }, b: { x: number; y: number }): Box => ({
  x: Math.min(a.x, b.x),
  y: Math.min(a.y, b.y),
  w: Math.abs(a.x - b.x),
  h: Math.abs(a.y - b.y),
});

/** What a link can end on: a file, or another window. */
function targetAt(l: Level, c: Catalog, x: number, y: number, from: string) {
  const near = { x: x - 12, y: y - 12, w: 24, h: 24 };
  const file = l.dateien.findLast((f) => overlap(fileBox(f, c), near));
  if (file) return file.id;
  const own = l.dinge.find((d) => d.id === from)!;
  const s = xSpot(own, c);
  if (Math.hypot(s.x - x, s.y - y) < 24) return null;
  return l.dinge.findLast((d) => d.id !== from && !isIcon(d) && inBox(dingBox(d, c), x, y))?.id;
}

function endLink(l: Level, c: Catalog, from: string, p: { x: number; y: number }) {
  const to = targetAt(l, c, p.x, p.y, from);
  if (to) linkTo(from, to);
}

const thingsIn = (l: Level, c: Catalog, area: Box) =>
  [
    ...l.dinge.filter((d) => overlap(dingBox(d, c), area)),
    ...l.dateien.filter((f) => overlap(fileBox(f, c), area)),
  ].map((t) => t.id);
