import { useEffect, useRef, useState } from "react";
import { isTyping } from "@/shared/lib/hotkeys";
import { errorMessage } from "@/shared/lib/utils";
import { Button } from "@game-tools/ui/button";
import { useTrash } from "../state";
import { drawFrame } from "./draw";
import { play, useGameCode, type Start } from "./game";

/** The real game in place of the board (that version, that level), with the keys it has in Ren'Py (engine/20_selbst_spielen.rpy). It always runs
 *  at 60 steps a second, however fast the screen is. */

const LEFT = new Set(["ArrowLeft", "KeyA"]);
const RIGHT = new Set(["ArrowRight", "KeyD"]);
const JUMP = new Set(["Space", "ArrowUp", "KeyW"]);
const STEP = 1 / 60;
/** What's open over the page and has the keys to itself. */
const POPUPS = "[role=dialog],[role=alertdialog],[role=menu],[role=listbox]";
const isElsewhere = (t: EventTarget | null) =>
  isTyping(t) || (t instanceof Element && t.closest(POPUPS) !== null);
/** After a hiccup, no more than this is caught up. */
const MOST = 6;

export function Player({ id, at }: { id: string; at: Start }) {
  const canvas = useRef<HTMLCanvasElement>(null);
  const pictures = useGameCode((s) => s.pictures);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    const stop = useTrash.getState().stop;
    const ctx = canvas.current!.getContext("2d")!;
    let held: string[] = [],
      jump = false,
      popup = false,
      failed = false,
      last = 0,
      rest = 0,
      frame = 0;

    const fail = (e: unknown) => {
      cancelAnimationFrame(frame);
      failed = true;
      setError(errorMessage(e).trim().split("\n").at(-1) ?? "");
    };
    const begin = () => play.start(useTrash.getState().files, id, at);
    /** The key pressed last counts, like in the game. */
    const dir = () => {
      const k = held.findLast((c) => LEFT.has(c) || RIGHT.has(c));
      return !k ? 0 : LEFT.has(k) ? -1 : 1;
    };
    const tick = (now: number) => {
      frame = requestAnimationFrame(tick);
      rest += last ? (now - last) / 1000 : STEP;
      last = now;
      // a little early is on time: a 60 Hz screen must not skip a step now and then
      const steps = Math.min(MOST, Math.floor(rest / STEP + 0.05));
      if (!steps) return;
      rest = steps === MOST ? 0 : rest - steps * STEP;
      try {
        const f = play.frame(steps, dir(), jump, now / 1000);
        jump = false;
        popup = f.popup;
        drawFrame(ctx, f.malen, pictures);
      } catch (e) {
        fail(e);
      }
    };

    const popupKey = (code: string) => {
      const way = LEFT.has(code) ? -1 : RIGHT.has(code) ? 1 : code === "Enter" ? 0 : null;
      if (way === null) return false;
      play.popup("taste", way);
    };
    /** What a key does in the game; false: nothing. */
    const press = (code: string): void | false => {
      if (popup) return popupKey(code);
      if (code === "KeyR") {
        // a test from the middle goes back to where it began, anything else is up to the game
        if (at) begin();
        else play.again();
      } else if (code === "KeyB") play.toBoss();
      else if (JUMP.has(code) || LEFT.has(code) || RIGHT.has(code)) {
        held.push(code);
        if (JUMP.has(code)) jump = true;
      } else return false;
    };
    const mine = new Set<string>();
    const down = (e: KeyboardEvent) => {
      if (e.ctrlKey || e.metaKey || e.altKey || isElsewhere(e.target)) return;
      if (e.code === "Escape" || e.code === "KeyP") stop();
      // held keys come again and again: they count once, but the page mustn't scroll
      else if (e.repeat ? !mine.has(e.code) : failed || press(e.code) === false) return;
      mine.add(e.code);
      e.preventDefault();
      e.stopPropagation();
    };
    const up = (e: KeyboardEvent) => {
      held = held.filter((k) => k !== e.code);
      mine.delete(e.code);
    };
    const letGo = () => {
      held = [];
    };

    if (document.activeElement instanceof HTMLElement) document.activeElement.blur();
    window.addEventListener("keydown", down, true);
    window.addEventListener("keyup", up, true);
    window.addEventListener("blur", letGo);
    try {
      begin();
      frame = requestAnimationFrame(tick);
    } catch (e) {
      fail(e);
    }
    return () => {
      cancelAnimationFrame(frame);
      window.removeEventListener("keydown", down, true);
      window.removeEventListener("keyup", up, true);
      window.removeEventListener("blur", letGo);
    };
  }, [id, at, pictures]);

  const mouse = (what: "maus" | "klick") => (e: React.PointerEvent) => {
    const r = canvas.current!.getBoundingClientRect();
    if (!error)
      play.popup(
        what,
        ((e.clientX - r.left) / r.width) * 1920,
        ((e.clientY - r.top) / r.height) * 1080,
      );
  };

  return (
    <div className="@container-size relative grid min-h-0 flex-1 place-items-center bg-black">
      <canvas
        ref={canvas}
        width={1920}
        height={1080}
        aria-label="The game"
        className="aspect-video w-[min(100cqw,177.78cqh)]"
        onPointerMove={mouse("maus")}
        onPointerDown={mouse("klick")}
      />
      {error !== null && (
        <div className="absolute inset-0 grid place-items-center bg-ink/90 px-8 text-center">
          <div className="max-w-lg space-y-3">
            <p className="font-sans text-xl text-paper">The game stopped</p>
            <p className="font-talk text-sm text-coral">{error}</p>
            <Button onClick={() => useTrash.getState().stop()}>Back to the board</Button>
          </div>
        </div>
      )}
    </div>
  );
}
