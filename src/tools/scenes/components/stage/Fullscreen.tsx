import { X } from "lucide-react";
import { useEffect, useEffectEvent, useRef, useState } from "react";
import { createPortal } from "react-dom";
import { IconButton } from "@game-tools/ui/icon-button";
import {
  animate,
  m,
  spring,
  useMotionValue,
  useReducedMotion,
  useTransform,
} from "@game-tools/ui/motion";
import { cursorTo, playBack, playOn, useSceneUi } from "../../lib/ui";
import { useScenes } from "../../state";
import type { Crawl } from "./crawl";
import { GameChoices, GameScreen, GameTextbox } from "./GameScreen";
import { StageLayers } from "./layers";
import type { SideLook } from "./morph";
import type { Screen } from "./useScreen";

/** The Preview as the fullscreen visual editor (for now: the game's screen at its real proportions), playing the scene
 *  like the game (lib/playback.ts). It grows out of the side Preview (`from`), its textbox moving from under the stage
 *  to where the game has it, and goes back there on close (`measure`: the side Preview as it is then). The bars around
 *  the 16:9 screen are the app's colour. Click, Space or Enter finishes the part of the line writing out, then goes on;
 *  transitions and timed pauses go on by themselves; → / ← and the wheel go a step on / a stop back; a choice follows
 *  its branch. Esc closes it, with the script's cursor on the line shown last. */
export function Fullscreen({
  screen,
  crawl,
  from,
  measure,
}: {
  screen: Screen;
  crawl: Crawl;
  from: SideLook;
  measure: () => SideLook | null;
}) {
  const { stage, cue, images, say, choices, layout, manifest } = screen;
  const play = useSceneUi((s) => s.play);
  const reduce = useReducedMotion();
  const [closing, setClosing] = useState(false);
  const root = useRef<HTMLDivElement>(null);
  const { fw, fh, fx, fy } = useWindowFit(layout);
  // where it grows out of, and goes back to (measured again on close: the window may have changed meanwhile)
  const [back, setBack] = useState(from);
  const { p, x, y, scale, borderRadius } = useGrowMorph(reduce, back, { fw, fx, fy });

  const close = () => {
    if (closing) return;
    const now = measure();
    if (now) setBack(now);
    setClosing(true);
    if (reduce) {
      finish();
      return;
    }
    void animate(p, 0, spring.smooth).then(finish);
  };
  const finish = () => {
    useSceneUi.setState({ play: null });
    cursorTo(useSceneUi.getState().line, useScenes.getState().mode === "live");
  };

  useAutoStep(play, closing, cue.length);
  // a choice waits for a pick, like the game
  const advance = () => {
    if (!crawl.next() && !choices) playOn();
  };
  const go = (dir: 1 | -1) => {
    if (dir === -1) playBack();
    else if (!choices) playOn();
  };
  useFullscreenKeys(root, { advance, go, close });
  const onWheel = useWheelSteps(go);

  return createPortal(
    <div
      ref={root}
      tabIndex={-1}
      className="group/full fixed inset-0 z-50 outline-none"
      onWheel={onWheel}
    >
      <m.div
        className="absolute inset-0 bg-ink"
        initial={reduce ? false : { opacity: 0 }}
        animate={{ opacity: closing ? 0 : 1 }}
        transition={{ duration: 0.2 }}
      />
      <m.div
        className="absolute origin-top-left"
        style={{ left: fx, top: fy, width: fw, height: fh, x, y, scale }}
      >
        <GameScreen layout={layout} className="h-full w-full cursor-pointer" onClick={advance}>
          <m.div className="absolute inset-0 overflow-hidden" style={{ borderRadius }}>
            <StageLayers stage={stage} cue={cue} manifest={manifest} over={images} />
          </m.div>
          {choices && <GameChoices choices={choices} layout={layout} onPick={(l) => playOn(l)} />}
          <GameTextbox
            say={say}
            pov={stage.pov}
            manifest={manifest}
            layout={layout}
            crawl={crawl}
            from={reduce ? null : back.box}
            p={p}
          />
        </GameScreen>
      </m.div>
      <IconButton
        icon={X}
        label="Close (Esc)"
        className="absolute right-3 top-3 opacity-0 transition-opacity group-hover/full:opacity-100"
        onClick={close}
      />
    </div>,
    document.body,
  );
}

/** The screen fitted into the window, centred. */
function useWindowFit(layout: Screen["layout"]) {
  const [win, setWin] = useState({ w: innerWidth, h: innerHeight });
  useEffect(() => {
    const on = () => setWin({ w: innerWidth, h: innerHeight });
    addEventListener("resize", on);
    return () => removeEventListener("resize", on);
  }, []);
  const k = Math.min(win.w / layout.w, win.h / layout.h);
  const fw = layout.w * k,
    fh = layout.h * k;
  return { fw, fh, fx: (win.w - fw) / 2, fy: (win.h - fh) / 2 };
}

/** The whole morph (stage, corners, textbox) runs on one value `p`: 0 = the side Preview's (`back`), 1 = fullscreen.
 *  It grows on opening. */
function useGrowMorph(
  reduce: boolean | null,
  back: SideLook,
  fit: { fw: number; fx: number; fy: number },
) {
  const p = useMotionValue(reduce ? 1 : 0);
  const grow = useEffectEvent(() => (reduce ? null : animate(p, 1, spring.smooth)));
  useEffect(() => {
    const a = grow();
    return () => a?.stop();
  }, []);
  // read each frame: `back` changes on close, while `p` is still 1 (so nothing jumps)
  const side = useRef({ x: 0, y: 0, scale: 1, r: 0 });
  side.current = {
    x: back.stage.x - fit.fx,
    y: back.stage.y - fit.fy,
    scale: back.stage.w / fit.fw,
    r: back.stage.r,
  };
  const mix = (a: number, b: number) => a + (b - a) * p.get();
  const x = useTransform(() => mix(side.current.x, 0)),
    y = useTransform(() => mix(side.current.y, 0));
  const scale = useTransform(() => mix(side.current.scale, 1));
  // the side stage's rounded corners (in game pixels, so they look the same at its size)
  const borderRadius = useTransform(() => `${mix(side.current.r, 0)}px`);
  return { p, x, y, scale, borderRadius };
}

/** A transition or a timed pause: the next step goes on by itself once it has played. */
function useAutoStep(play: { auto?: number | null } | null, closing: boolean, cueLength: number) {
  const length = useEffectEvent(() => cueLength); // the cue comes with the step
  useEffect(() => {
    if (play?.auto == null || closing) return;
    const t = setTimeout(() => playOn(), Math.max(play.auto, length()) * 1000);
    return () => clearTimeout(t);
  }, [play, closing]);
}

type Keys = { advance: () => void; go: (dir: 1 | -1) => void; close: () => void };

const KEY_ACTS: Record<string, (k: Keys) => void> = {
  Escape: (k) => k.close(),
  " ": (k) => k.advance(),
  Enter: (k) => k.advance(),
  ArrowRight: (k) => k.go(1),
  ArrowDown: (k) => k.go(1),
  PageDown: (k) => k.go(1),
  ArrowLeft: (k) => k.go(-1),
  ArrowUp: (k) => k.go(-1),
  PageUp: (k) => k.go(-1),
};

/** Keys go to this view only (not to the script behind it). */
function useFullscreenKeys(root: React.RefObject<HTMLDivElement | null>, acts: Keys) {
  const keys = useRef(acts);
  keys.current = acts;
  useEffect(() => {
    (document.activeElement as HTMLElement | null)?.blur();
    root.current?.focus();
    const on = (e: KeyboardEvent) => {
      if (!Object.hasOwn(KEY_ACTS, e.key)) return;
      e.preventDefault();
      e.stopPropagation();
      KEY_ACTS[e.key](keys.current);
    };
    addEventListener("keydown", on, true);
    return () => removeEventListener("keydown", on, true);
  }, [root]);
}

/** The wheel goes a step on or back (one per flick). */
function useWheelSteps(go: (dir: 1 | -1) => void) {
  const wheelAt = useRef(0);
  return (e: React.WheelEvent) => {
    if (Math.abs(e.deltaY) < 4 || e.timeStamp - wheelAt.current < 180) return;
    wheelAt.current = e.timeStamp;
    go(e.deltaY > 0 ? 1 : -1);
  };
}
