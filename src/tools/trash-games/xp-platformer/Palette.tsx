import { useEffect, useRef } from "react";
import { cn } from "@game-tools/ui/cn";
import { Tooltip } from "@game-tools/ui/tooltip";
import type { Open } from "../state";
import { useGameCode, type Look } from "./game";
import { become, isIcon, isProgram, nameOf } from "./level";
import { useBoard, type Stamp } from "./view";

/** What can be put into a level, and only what its version can have: press one and drag it onto the board, or click it
 *  and then the place. */

/** A picture drawn into a small box, whole. */
function Thumb({ name }: { name: string }) {
  const img = useGameCode((s) => s.pictures.get(name));
  const ref = useRef<HTMLCanvasElement>(null);
  useEffect(() => {
    const c = ref.current;
    if (!c || !img) return;
    c.width = img.width;
    c.height = img.height;
    c.getContext("2d")!.drawImage(img, 0, 0);
  }, [img]);
  return <canvas ref={ref} aria-hidden className="absolute inset-1 h-10 w-10 object-contain" />;
}

const same = (a: Stamp | null, b: Stamp) => !!a && JSON.stringify(a) === JSON.stringify(b);

function Tile({
  stamp,
  label,
  children,
}: {
  stamp: Stamp;
  label: string;
  children: React.ReactNode;
}) {
  const on = useBoard((s) => same(s.stamp, stamp));
  return (
    <Tooltip label={label}>
      <button
        type="button"
        aria-label={label}
        aria-pressed={on}
        onPointerDown={(e) => {
          if (e.button) return;
          // the board gets the rest of this drag
          e.currentTarget.releasePointerCapture(e.pointerId);
          useBoard.getState().set({ stamp: on ? null : stamp });
        }}
        onKeyDown={(e) => {
          if (e.key === "Enter") useBoard.getState().set({ stamp: on ? null : stamp });
        }}
        className={cn(
          "relative grid h-12 w-12 min-w-10 touch-none place-items-center rounded-md transition-colors select-none hover:bg-ink-3",
          on && "bg-caramel/20",
        )}
      >
        {children}
      </button>
    </Tooltip>
  );
}

export function Palette({ open: { version } }: { open: Open }) {
  const catalog = useGameCode((s) => s.catalog)!;
  const look: Look = catalog.looks[version.look];
  const can = (what: string) => version.kann.includes(what);
  // a window that does something stands for its picture; that it can also be a plain one is in the panel
  const parts = version.teile.filter(
    (t) => t.art !== "Fenster" || !version.teile.some((o) => o.bild === t.bild && isProgram(o)),
  );
  return (
    <div className="flex shrink-0 justify-center-safe gap-0.5 overflow-x-auto border-t border-ink-line/60 px-3 py-1.5">
      {parts.map(({ art, bild }) => {
        const ding = become({ art, bild }, art, bild);
        return (
          <Tile key={`${art}${bild}`} stamp={{ kind: "ding", ding }} label={nameOf(ding)}>
            <Thumb name={look[isIcon(ding) ? "icon" : "fenster"][bild]} />
          </Tile>
        );
      })}
      {can("dateien") && (
        <Tile stamp={{ kind: "file" }} label="Datei">
          <span
            className="h-7 w-5.5 border-2"
            style={{ background: look.datei[1], borderColor: look.datei[0] }}
          />
        </Tile>
      )}
      {can("loecher") && (
        <Tile stamp={{ kind: "hole" }} label="Hole">
          <span className="h-3 w-9 border-x-4 border-coral bg-black" />
        </Tile>
      )}
    </div>
  );
}
