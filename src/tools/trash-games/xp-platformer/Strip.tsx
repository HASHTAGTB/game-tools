import { useEffect, useRef, useState } from "react";
import { Plus, X } from "lucide-react";
import { menuItemCls } from "@game-tools/ui/menu-item";
import { m, spring } from "@game-tools/ui/motion";
import { Popover } from "@game-tools/ui/popover";
import { cn } from "@game-tools/ui/cn";
import { usePick } from "@/shared/lib/usePick";
import { useTrash, type Open } from "../state";
import { useGameCode, type Sight } from "./game";
import type { Level } from "./level";
import { paintStretch } from "./paint";
import { HEIGHT, useBoard, type View } from "./view";
import { addWorld, arrangeWorlds, worldsOf, worldsToAdd, type World } from "./worlds";

/** The whole level at once, true to scale: what the board shows is lit, a press goes there. Where a version can have
 *  several worlds, their names are on it: drag one to another place, take one out, or put one more in front of the boss. */

/** The row of the names, in px: what's in the level is drawn below it. */
const NAMES = 20;

let drags = 0;

export function Strip({ open, view, sight }: { open: Open; view: View; sight: Sight | null }) {
  const { level, version, room } = open;
  const catalog = useGameCode((s) => s.catalog)!;
  const width = useBoard((s) => s.size.w);
  const strip = useRef<HTMLDivElement>(null);
  /** The one being dragged: its place now, the undo step this drag is, and the level as it was at the press with the
   *  order its worlds have now. Always worked out from there, so back in its place everything is as before. */
  const [drag, setDrag] = useState<{
    i: number;
    key: string;
    was: Level;
    order: World[];
  } | null>(null);
  // the same world keeps its element while it moves
  const [known, setKnown] = useState<number[]>([]);

  const named = version.kann.includes("welten");
  const top = named ? NAMES : 0;
  const worlds = worldsOf(level, version, room);
  const keys = keysFor(worlds.length, known);
  const last = worlds.at(-1)!;
  const arrange = (was: Level, order: World[], key?: string) =>
    useTrash.getState().edit((l) => arrangeWorlds(l, was, order, open, catalog), key);
  const names = (look: string) => catalog.looks[look]?.name ?? look;

  const share = (x: number) => `${(x / level.ende) * 100}%`;
  const place = (from: number, to: number) => ({ left: share(from), width: share(to - from) });
  /** They only slide when a world is moved, put in or taken out, not when the level gets longer. */
  const slide = { layout: true, layoutDependency: keys.join(), transition: spring.smooth };

  /** Where in the level the pointer is. */
  const levelX = (e: React.PointerEvent) => {
    const r = strip.current!.getBoundingClientRect();
    return ((e.clientX - r.left) / r.width) * level.ende;
  };
  const goThere = (e: React.PointerEvent) => {
    // only a drag that began here: one from the palette to the board passes over it
    if (e.currentTarget.hasPointerCapture(e.pointerId)) useBoard.getState().goTo(levelX(e));
  };

  const over = (e: React.PointerEvent) => {
    if (!drag) return;
    const x = Math.max(0, Math.min(last.to - 1, levelX(e)));
    const to = worlds.findIndex((w) => x >= w.from && x < w.to);
    if (to < 0 || to === drag.i) return;
    // only past its middle, else two of different length would swap back and forth
    const middle = (worlds[to].from + worlds[to].to) / 2;
    if (to > drag.i ? x < middle : x > middle) return;
    const swap = <T,>(list: T[]) => {
      const next = [...list];
      next.splice(to, 0, ...next.splice(drag.i, 1));
      return next;
    };
    setKnown(swap(keys));
    const order = swap(drag.order);
    arrange(drag.was, order, drag.key);
    setDrag({ ...drag, i: to, order });
  };

  return (
    <div
      ref={strip}
      className={cn(
        "relative shrink-0 overflow-hidden border-t border-ink-line/60 select-none",
        named ? "h-15" : "h-10",
      )}
    >
      <div
        aria-label="The whole level: click to go there"
        className="absolute inset-0 cursor-pointer touch-none"
        onPointerDown={(e) => {
          if (e.button) return;
          e.currentTarget.setPointerCapture(e.pointerId);
          goThere(e);
        }}
        onPointerMove={goThere}
      />
      {worlds.map((w, i) => (
        <m.div
          key={keys[i]}
          {...slide}
          style={place(w.from, w.to)}
          className={cn(
            "pointer-events-none absolute inset-y-0 overflow-hidden",
            drag?.i === i && "z-1",
          )}
        >
          <Stretch open={open} {...w} top={top} width={width} />
          {i > 0 && <span className="absolute inset-y-0 left-0 w-px bg-ink" />}
          {named && (
            <m.div
              layout="position"
              layoutDependency={slide.layoutDependency}
              transition={spring.smooth}
              className={cn(
                "group/world absolute top-0.5 left-1 flex h-5 max-w-[calc(100%-0.5rem)] touch-none items-center gap-0.5 rounded-md pl-1.5",
                worlds.length > 1 &&
                  "pointer-events-auto cursor-grab transition-colors hover:bg-black/50",
                drag?.i === i && "cursor-grabbing bg-black/50",
              )}
              onPointerDown={(e) => {
                if (e.button) return;
                const { size, view: v, goTo } = useBoard.getState();
                goTo(w.from + size.w / v.z / 2);
                e.currentTarget.setPointerCapture(e.pointerId);
                setDrag({ i, key: `dragworld${++drags}`, was: level, order: worlds });
              }}
              onPointerMove={over}
              onPointerUp={() => setDrag(null)}
              onPointerCancel={() => setDrag(null)}
            >
              <span className="min-w-0 truncate font-talk text-sm leading-5 font-bold text-white [text-shadow:0_1px_3px_#000,0_0_8px_#000]">
                {names(w.look)}
              </span>
              {worlds.length > 1 && (
                <button
                  type="button"
                  aria-label={`Take out ${names(w.look)}, with everything in it`}
                  title="Take it out, with everything in it"
                  className="grid h-5 w-5 shrink-0 place-items-center rounded-md text-white opacity-0 transition-opacity group-hover/world:opacity-100 hover:bg-black/50 focus-visible:opacity-100 [@media(hover:none)]:opacity-100"
                  onPointerDown={(e) => e.stopPropagation()}
                  onClick={() => {
                    setKnown(keys.filter((_, k) => k !== i));
                    useTrash.getState().select([]);
                    arrange(
                      level,
                      worlds.filter((o) => o !== w),
                    );
                  }}
                >
                  <X className="h-3.5 w-3.5" />
                </button>
              )}
            </m.div>
          )}
        </m.div>
      ))}
      <m.div
        {...slide}
        style={place(last.to, level.ende)}
        className="pointer-events-none absolute inset-y-0 overflow-hidden"
      >
        <Stretch
          open={open}
          look={last.look}
          from={last.to}
          to={level.ende}
          top={top}
          width={width}
          boss
        />
        {named && (
          <div className="absolute top-0.5 left-1">
            <AddWorld open={open} worlds={worlds} nameOf={names} />
          </div>
        )}
      </m.div>
      {width > 0 && view.z > 0 && (
        <div
          className="pointer-events-none absolute inset-y-0 z-2 rounded-xs shadow-[0_0_0_9999px_rgb(43_40_38/.5)] outline-2 -outline-offset-2 outline-paper"
          style={place(view.x, view.x + width / view.z)}
        />
      )}
      {sight && (
        <span
          className="pointer-events-none absolute z-2 h-2 w-2 -translate-1/2 rounded-full bg-paper shadow-[0_0_0_1.5px_#2b2826]"
          style={{
            left: share(sight.x),
            top: `calc(${top}px + (100% - ${top}px) * ${(catalog.BODEN - sight.hoch) / HEIGHT} - 4px)`,
          }}
        />
      )}
    </div>
  );
}

/** The canvas at the size of its box, in device pixels. */
export function fitCanvas(el: HTMLCanvasElement, w: number, h: number) {
  const dpr = devicePixelRatio || 1;
  if (el.width !== Math.round(w * dpr)) el.width = Math.round(w * dpr);
  if (el.height !== Math.round(h * dpr)) el.height = Math.round(h * dpr);
  return dpr;
}

/** A world or the boss room, with what's in it. Painted again only when that changes, not while the board scrolls. */
function Stretch({
  open: { level },
  look,
  from,
  to,
  top,
  width,
  boss = false,
}: World & { open: Open; top: number; width: number; boss?: boolean }) {
  const { catalog, pictures } = usePick(useGameCode, "catalog", "pictures");
  const selection = useTrash((s) => s.selection);
  const ref = useRef<HTMLCanvasElement>(null);
  useEffect(() => {
    const el = ref.current!;
    // it's as wide as its part of the strip, so it has to be fitted again whenever that is another width
    if (!catalog || !width || !el.clientWidth) return;
    const dpr = fitCanvas(el, el.clientWidth, el.clientHeight);
    paintStretch(
      el.getContext("2d")!,
      { level, catalog, pictures, selection },
      { look, from, to, boss },
      top,
      dpr,
    );
  }, [level, catalog, pictures, selection, look, from, to, boss, top, width]);
  return <canvas ref={ref} aria-hidden className="absolute inset-0 h-full w-full" />;
}

/** As many keys as there are worlds: the ones they had, and new ones for the rest. */
function keysFor(count: number, known: number[]) {
  const keys = known.slice(0, count);
  for (let k = 0; keys.length < count; k++) if (!known.includes(k)) keys.push(k);
  return keys;
}

function AddWorld({
  open,
  worlds,
  nameOf,
}: {
  open: Open;
  worlds: World[];
  nameOf: (look: string) => string;
}) {
  const [shown, setShown] = useState(false);
  const catalog = useGameCode((s) => s.catalog)!;
  return (
    <Popover
      open={shown}
      onOpenChange={setShown}
      side="top"
      align="end"
      className="w-52 p-1.5"
      trigger={
        <button
          type="button"
          aria-label="Add a world"
          title="Add a world"
          className="pointer-events-auto grid h-5 w-6 place-items-center rounded-md text-white transition-colors hover:bg-black/50"
        >
          <Plus className="h-4 w-4 drop-shadow-[0_1px_2px_#000]" />
        </button>
      }
    >
      {worldsToAdd(catalog, open.version, worlds).map((look) => (
        <button
          key={look}
          type="button"
          className={cn(menuItemCls(), "w-full hover:bg-paper/8 hover:text-paper")}
          onClick={() => {
            useTrash.getState().edit((l) => addWorld(l, look, open, catalog));
            setShown(false);
          }}
        >
          {nameOf(look)}
        </button>
      ))}
    </Popover>
  );
}
