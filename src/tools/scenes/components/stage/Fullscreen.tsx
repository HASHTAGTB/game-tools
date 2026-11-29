import { X } from "lucide-react";
import { useEffect, useRef, useState } from "react";
import { createPortal } from "react-dom";
import { IconButton } from "@/shared/ui/icon-button";
import { animate, m, spring, useMotionValue, useReducedMotion, useTransform } from "@/shared/ui/motion";
import type { Script } from "../../lib/script";
import { cursorTo, showLine, useSceneUi, type FullFrom, type SideBox } from "../../lib/ui";
import { useScenes } from "../../state";
import { GameChoices, GameScreen, GameTextbox, type TextboxFrom } from "./GameScreen";
import { StageLayers } from "./layers";
import { useScreen } from "./useScreen";

/** The Preview as the fullscreen visual editor (for now: the game's screen at its real proportions). It grows out of
 *  the side Preview, its textbox moving from under the stage to where the game has it, and goes back there on close.
 *  The bars around the 16:9 screen are the app's colour. You go through the scene like in the game: click, Space or
 *  Enter finishes the line, then goes to the next; → / ← and the wheel go forth and back; a choice follows its branch.
 *  Esc closes it, with the script's cursor on the line shown last. */
export function Fullscreen({ from }: { from: FullFrom }) {
  const { stage, cue, images, say, choices, layout, moved, script, line, manifest } = useScreen();
  const reduce = useReducedMotion();
  const [closing, setClosing] = useState(false);
  const crawl = useRef<{ done: boolean; skip: () => void }>({ done: true, skip: () => {} });
  const root = useRef<HTMLDivElement>(null);

  // the screen fitted into the window, centred
  const [win, setWin] = useState({ w: innerWidth, h: innerHeight });
  useEffect(() => {
    const on = () => setWin({ w: innerWidth, h: innerHeight });
    addEventListener("resize", on);
    return () => removeEventListener("resize", on);
  }, []);
  const k = Math.min(win.w / layout.w, win.h / layout.h);
  const fw = layout.w * k, fh = layout.h * k, fx = (win.w - fw) / 2, fy = (win.h - fh) / 2;

  // where it grows out of (and goes back to): the side Preview's screen, measured again on close (the window may
  // have changed meanwhile)
  const [back, setBack] = useState(from);
  const kSide = back.stage.w / layout.w;
  const tbFrom: TextboxFrom | null = back.box && {
    ...(Object.fromEntries(Object.entries(back.box).map(([key, v]) => [key, typeof v === "number" ? v / kSide : v])) as SideBox),
    x: (back.box.x - back.stage.x) / kSide, y: (back.box.y - back.stage.y) / kSide,
  };

  // the whole morph (stage, corners, textbox) runs on this one value: 0 = the side Preview's, 1 = fullscreen
  const p = useMotionValue(reduce ? 1 : 0);
  useEffect(() => {
    if (reduce) return;
    const a = animate(p, 1, spring.smooth);
    return () => a.stop();
  }, []);   // eslint-disable-line react-hooks/exhaustive-deps
  // read each frame: `back` changes on close, while `p` is still 1 (so nothing jumps)
  const side = useRef({ x: 0, y: 0, scale: 1, r: 0 });
  side.current = { x: back.stage.x - fx, y: back.stage.y - fy, scale: back.stage.w / fw, r: back.stage.r / kSide };
  const mix = (a: number, b: number) => a + (b - a) * p.get();
  const x = useTransform(() => mix(side.current.x, 0)), y = useTransform(() => mix(side.current.y, 0));
  const scale = useTransform(() => mix(side.current.scale, 1));
  // the side stage's rounded corners (in game pixels, so they look the same at its size)
  const borderRadius = useTransform(() => `${mix(side.current.r, 0)}px`);

  const close = () => {
    if (closing) return;
    // the side Preview again: the window may have changed meanwhile, and the textbox shows the line shown last (no
    // textbox found: it just goes along with the stage)
    const el = document.querySelector<HTMLElement>("[data-preview-screen]");
    const box = document.querySelector<HTMLElement>("[data-preview-box]");
    if (el) setBack({ stage: stageFrom(el), box: box && boxFrom(box) });
    setClosing(true);
    if (reduce) return done();
    animate(p, 0, spring.smooth).then(done);
  };
  const done = () => {
    useSceneUi.setState({ full: null });
    cursorTo(useSceneUi.getState().line, useScenes.getState().mode === "live");
  };

  // closing: nothing moves on any more (the side Preview shows where it was)
  const go = (dir: 1 | -1) => { if (script && !closing) { const n = stopFrom(script, line, dir); if (n) showLine(n); } };
  const advance = () => {
    if (closing) return;
    if (!crawl.current.done) return crawl.current.skip();
    if (!choices) go(1);   // a choice waits for a pick, like the game
  };

  // keys go to this view only (not to the script behind it)
  const keys = useRef({ advance, go, close });
  keys.current = { advance, go, close };
  useEffect(() => {
    (document.activeElement as HTMLElement | null)?.blur();
    root.current?.focus();
    const on = (e: KeyboardEvent) => {
      const k = keys.current;
      const act = e.key === "Escape" ? k.close : e.key === " " || e.key === "Enter" ? k.advance
        : e.key === "ArrowRight" || e.key === "ArrowDown" || e.key === "PageDown" ? () => k.go(1)
        : e.key === "ArrowLeft" || e.key === "ArrowUp" || e.key === "PageUp" ? () => k.go(-1) : null;
      if (!act) return;
      e.preventDefault();
      e.stopPropagation();
      act();
    };
    addEventListener("keydown", on, true);
    return () => removeEventListener("keydown", on, true);
  }, []);
  const wheelAt = useRef(0);
  const onWheel = (e: React.WheelEvent) => {
    if (Math.abs(e.deltaY) < 4 || e.timeStamp - wheelAt.current < 180) return;
    wheelAt.current = e.timeStamp;
    go(e.deltaY > 0 ? 1 : -1);
  };

  return createPortal(
    <div ref={root} tabIndex={-1} className="group/full fixed inset-0 z-50 outline-none" onWheel={onWheel}>
      <m.div className="absolute inset-0 bg-ink" initial={reduce ? false : { opacity: 0 }} animate={{ opacity: closing ? 0 : 1 }} transition={{ duration: 0.2 }} />
      <m.div className="absolute origin-top-left" style={{ left: fx, top: fy, width: fw, height: fh, x, y, scale }}>
        <GameScreen layout={layout} className="h-full w-full cursor-pointer" onClick={advance}>
          <m.div className="absolute inset-0 overflow-hidden" style={{ borderRadius }}>
            <StageLayers stage={stage} cue={cue} manifest={manifest} over={images} />
          </m.div>
          {choices && <GameChoices choices={choices} layout={layout} onPick={l => { if (script && !closing) showLine(stopFrom(script, l, 1) ?? l); }} />}
          <GameTextbox say={say} pov={stage.pov} manifest={manifest} layout={layout} restart={moved} wait={cue.length}
            from={reduce ? null : tbFrom} p={p} onCrawl={(d, skip) => { crawl.current = { done: d, skip }; }} />
        </GameScreen>
      </m.div>
      <IconButton icon={X} label="Close (Esc)" className="absolute right-3 top-3 opacity-0 transition-opacity group-hover/full:opacity-100" onClick={close} />
    </div>,
    document.body,
  );
}

/** The next (`dir` 1) or previous (-1) line the game stops at: something said, or a menu. Going on follows `jump`s to
 *  labels in this file, like the game; going back just goes up the file. */
function stopFrom(s: Script, line: number, dir: 1 | -1) {
  const labels = new Map<string, number>();
  if (dir === 1) s.parsed.forEach((p, i) => { if (p?.kind === "label") labels.set(p.name, i); });
  for (let i = line - 1 + dir, hops = 0; i >= 0 && i < s.parsed.length; i += dir) {
    const p = s.parsed[i];
    if (p?.kind === "say" || (p?.kind === "stmt" && p.stmt.kind === "menu")) return i + 1;
    if (dir === 1 && p?.kind === "stmt" && p.stmt.kind === "jump" && labels.has(p.stmt.target) && hops++ < 100) i = labels.get(p.stmt.target)!;
  }
  return null;
}

const px = (v: string) => parseFloat(v) || 0;

/** The side Preview's stage on screen (`[data-preview-screen]`), for the fullscreen view to grow out of: inside its
 *  border, where GameScreen scales the game's screen to (its clientWidth), and the corner inside the border. */
export function stageFrom(el: HTMLElement): FullFrom["stage"] {
  const r = el.getBoundingClientRect();
  return { x: r.left + el.clientLeft, y: r.top + el.clientTop, w: el.clientWidth, h: el.clientHeight,
    r: Math.max(0, px(getComputedStyle(el).borderTopLeftRadius) - el.clientLeft) };
}

/** The side textbox's place and look (`[data-preview-box]`), for the fullscreen one to grow out of. Read from the DOM,
 *  so it's right whatever index.css and the Preview give it. */
export function boxFrom(el: HTMLElement): SideBox | null {
  const b = el.querySelector<HTMLElement>(".say-box"), p = el.querySelector<HTMLElement>(".say-text"), tab = el.querySelector<HTMLElement>(".say-tab");
  if (!b || !p) return null;
  const r = b.getBoundingClientRect(), pr = p.getBoundingClientRect(), bs = getComputedStyle(b), ps = getComputedStyle(p);
  const [tileW = 120, tileH = 72] = (getComputedStyle(b, "::before").maskSize || "").split(" ").map(px);
  const ts = tab && getComputedStyle(tab), tr = tab?.getBoundingClientRect();
  const size = px(ps.fontSize);
  return {
    x: r.left, y: r.top, w: r.width, h: r.height, size, line: px(ps.lineHeight) || size * 1.7, font: ps.fontFamily, weight: ps.fontWeight,
    // the text itself: inside the box's border and the text's padding
    textX: pr.left - r.left + px(ps.paddingLeft), textY: pr.top - r.top + px(ps.paddingTop), textW: pr.width - px(ps.paddingLeft) - px(ps.paddingRight),
    bw: px(bs.borderTopWidth), br: px(bs.borderTopLeftRadius), stroke: px(ps.webkitTextStrokeWidth), tileW, tileH,
    tabX: tr ? tr.left - r.left : 16, tabTop: tr ? tr.bottom - r.top : 4, tabSize: ts ? px(ts.fontSize) : 16,
    tabLine: ts ? px(ts.lineHeight) || px(ts.fontSize) : 16, tabR: ts ? px(ts.borderTopLeftRadius) : 12,
    tabPadT: ts ? px(ts.paddingTop) : 6, tabPadR: ts ? px(ts.paddingRight) : 14, tabPadB: ts ? px(ts.paddingBottom) : 4, tabPadL: ts ? px(ts.paddingLeft) : 14,
  };
}
