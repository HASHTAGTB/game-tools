import { useLayoutEffect, useState } from "react";
import { create } from "zustand";
import { cn } from "@/shared/lib/utils";
import { useReducedMotion } from "@/shared/ui/motion";
import type { Beat } from "../../lib/renpyText";

/** When the line now writing out started, and whether it was skipped. Shared by every crawl with the same key (the
 *  side Preview's and the fullscreen view's), so they're always at the same character: opening or closing the
 *  fullscreen view carries on where the other one was, and a skip in one is a skip in both. */
const clock = create<{ key: string; t0: number; skipped: boolean }>(() => ({ key: "", t0: 0, skipped: false }));

/** How many beats are out, starting after `wait` seconds. Restarts when `key` changes; Infinity when done or skipped. */
export function useCrawl(beats: Beat[], key: string, wait = 0): [number, () => void] {
  const reduce = useReducedMotion();
  const [shown, setShown] = useState(Infinity);
  const skipped = clock(s => s.key === key && s.skipped);
  // before paint: else the whole line shows for a frame before it starts writing out
  useLayoutEffect(() => {
    if (reduce || !beats.length || skipped) return setShown(Infinity);
    let c = clock.getState();
    if (c.key !== key) clock.setState(c = { key, t0: performance.now(), skipped: false });
    // when each beat is due (pauses as written, but at most 1.5s so the preview never stalls)
    const due: number[] = [];
    let t = wait * 1000;
    for (const b of beats) { t += b.kind === "char" ? 1000 / b.cps : Math.min(1.5, b.seconds) * 1000; due.push(t); }
    let raf = 0;
    const tick = (now: number) => {
      const el = now - c.t0;
      let n = 0;
      while (n < due.length && due[n] <= el) n++;
      setShown(n >= due.length ? Infinity : n);
      if (n < due.length) raf = requestAnimationFrame(tick);
    };
    tick(performance.now());
    return () => cancelAnimationFrame(raf);
    // eslint-disable-next-line react-hooks/exhaustive-deps -- only moving to another line restarts it, not typing
  }, [key, reduce, skipped]);
  return [shown, () => clock.setState(s => ({ ...s, key, skipped: true }))];
}

export function Crawled({ beats, shown }: { beats: Beat[]; shown: number }) {
  return beats.map((b, i) => b.kind === "pause" ? null : (
    <span key={i} className={cn(i >= shown && "invisible", b.style.i && "italic", b.style.b && "font-extrabold", b.style.u && "underline", b.style.s && "line-through")}
      style={b.style.i ? { fontSynthesis: "style" } : undefined}>{b.ch}</span>
  ));
}
