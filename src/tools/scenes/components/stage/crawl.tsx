import { useEffectEvent, useLayoutEffect, useMemo, useState } from "react";
import { cn } from "@game-tools/ui/cn";
import { useReducedMotion } from "@game-tools/ui/motion";
import { beatsOf, type Beat } from "../../lib/renpyText";
import type { Say } from "./useScreen";

/** The line in the textbox writing out: its beats, how many are out (Infinity: all of it), and `next`, a click: it
 *  finishes the part writing out, or goes on after a click wait; false when the line was already all out. */
export type Crawl = { beats: Beat[]; shown: number; done: boolean; next: () => boolean };

/** The part writing out: from beat `from`, started at `t0` (after `wait` seconds). `game`: like the game, pauses as long
 *  as written and a click wait (`{w}`, `{p}`) waits for a click; else (the side Preview) pauses are at most 1.5s and a
 *  click wait is a short pause, so the preview never stalls. */
type Run = { key: string; from: number; t0: number; wait: number; game: boolean };

/** The text crawl of `say` at the game's speed (`cps`). Starts over when `key` changes (after `wait` seconds: the
 *  transitions on the way), the way it writes out (`game`) taken from then on. One crawl feeds both textboxes, the side
 *  Preview's and the fullscreen view's, so opening or closing carries on at the same character. */
export function useCrawl(
  say: Say | null,
  cps: number,
  key: string,
  wait: number,
  game: boolean,
): Crawl {
  const reduce = useReducedMotion();
  const raw = say?.raw;
  const beats = useMemo(() => (raw === undefined ? [] : beatsOf(raw, cps)), [raw, cps]);
  const [run, setRun] = useState<Run>({ key: "", from: 0, t0: 0, wait: 0, game });
  const [shown, setShown] = useState(Infinity);
  // where the run stops: its next click wait, else the end
  const stopOf = (r: Run) => {
    if (r.game)
      for (let i = r.from; i < beats.length; i++) {
        const b = beats[i];
        if (b.kind === "pause" && b.click) return i;
      }
    return beats.length;
  };

  // what the effect reads without restarting on it
  const latest = useEffectEvent(() => ({ beats, wait, game, stopOf }));
  // before paint: else the whole line shows for a frame before it starts writing out
  useLayoutEffect(() => {
    const { beats, wait, game, stopOf } = latest();
    if (reduce || !beats.length) return setShown(Infinity);
    if (run.key !== key) {
      setRun({ key, from: 0, t0: performance.now(), wait, game });
      return setShown(0);
    }
    const stop = stopOf(run);
    const due: number[] = [];
    let t = run.wait * 1000;
    for (let i = run.from; i < stop; i++) {
      const b = beats[i];
      t +=
        b.kind === "char" ? 1000 / b.cps : (run.game ? b.seconds : Math.min(1.5, b.seconds)) * 1000;
      due.push(t);
    }
    let raf = 0;
    const tick = (now: number) => {
      let n = 0;
      while (n < due.length && due[n] <= now - run.t0) n++;
      setShown(n < due.length ? run.from + n : stop < beats.length ? stop : Infinity);
      if (n < due.length) raf = requestAnimationFrame(tick);
    };
    tick(performance.now());
    return () => cancelAnimationFrame(raf);
    // only moving to another line restarts it, not typing
  }, [key, run, reduce]);

  const next = () => {
    if (reduce || shown === Infinity || run.key !== key) return false;
    const stop = stopOf(run);
    setRun(
      shown < stop
        ? { ...run, t0: -Infinity }
        : { ...run, from: stop + 1, t0: performance.now(), wait: 0 },
    );
    return true;
  };
  return { beats, shown, done: shown === Infinity, next };
}

export function Crawled({ crawl: { beats, shown } }: { crawl: Crawl }) {
  return beats.map((b, i) =>
    b.kind === "pause" ? null : (
      <span
        key={i}
        className={cn(
          i >= shown && "invisible",
          b.style.i && "italic",
          b.style.b && "font-extrabold",
          b.style.u && "underline",
          b.style.s && "line-through",
        )}
        style={b.style.i ? { fontSynthesis: "style" } : undefined}
      >
        {b.ch}
      </span>
    ),
  );
}
