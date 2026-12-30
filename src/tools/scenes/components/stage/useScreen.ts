import { useEffect, useEffectEvent, useLayoutEffect, useMemo, useRef, useState } from "react";
import { preloadAssets } from "@/shared/lib/assetUrl";
import { useGame } from "@/shared/lib/game";
import type { Manifest } from "@/shared/lib/manifest";
import { DEFAULT_LAYOUT } from "@/shared/lib/gameLayout";
import { useMemoOn } from "@/shared/lib/useMemoOn";
import { useReducedMotion } from "@game-tools/ui/motion";
import { cueBetween, cueOver, cueWith, STILL, type Cue } from "../../lib/motion";
import { choicesAt, type Choices } from "../../lib/playback";
import type { Script } from "../../lib/script";
import { EMPTY_STAGE, playScript, stageAlong, type Stage } from "../../lib/stage";
import { useSceneUi, type Peek } from "../../lib/ui";
import { useSpriteFiles } from "../../lib/sprites";

/** What the player sees at the line in focus: the stage (with the transitions played getting there, or an open card's
 *  hovered option), the line in the textbox and the choices on screen. Worked out once, in the Preview, for both its
 *  views. While the fullscreen view plays the scene (`play`), the stage is the one along the lines it ran, with the
 *  transitions of its last step at their real length. */
export type Say = { who: string | null; raw: string; n: number };
export type Screen = ReturnType<typeof useScreen>;

/** What the Preview follows in the scenes UI: the script, the line in focus and its moves, the fullscreen view's
 *  playback, an open card's hovered option (none while playing). */
function useScreenUi() {
  const script = useSceneUi((s) => s.script);
  const line = useSceneUi((s) => s.line);
  const moved = useSceneUi((s) => s.moved);
  const play = useSceneUi((s) => s.play);
  const peek = useSceneUi((s) => (s.play ? null : s.peek));
  return { script, line, moved, play, peek };
}

type Playback = NonNullable<ReturnType<typeof useScreenUi>["play"]>;
type Shown = { stage: Stage; cue: Cue };

/** The fullscreen view's stage, and its last step played (only a step plays anything, not typing). */
function usePlayed(play: Playback | null, script: Script | null, manifest: Manifest | null) {
  const reduce = useReducedMotion();
  return useMemoOn([play], () => {
    if (!play || !script) return null;
    const moves = !reduce && play.start < play.path.length;
    return {
      stage: stageAlong(script, play.path),
      cue: moves ? cueOver(script, play.path, play.start, manifest, true) : STILL,
    };
  });
}

/** What's on screen: the fullscreen view's step, else a played peek, else the stage at the line (with a peeked stage
 *  option over it; a peek plays nothing else). */
function screenOf(played: Shown | null, peeked: Shown | null, peek: Peek | null, shown: Shown) {
  if (played) return { ...played, images: undefined };
  const images = peek && "images" in peek ? peek.images : undefined;
  if (peeked) return { ...peeked, images };
  if (!peek) return { ...shown, images };
  return {
    stage: "stage" in peek ? { ...shown.stage, ...peek.stage } : shown.stage,
    cue: STILL,
    images,
  };
}

/** The textbox writes its line out again on every move, except on a step of the fullscreen view that only plays a
 *  transition (the line from before stays as it is); opening and closing it isn't a move. */
function useSayKey(moved: number, play: Playback | null, say: Say | null) {
  const said = useRef({ moved, at: moved });
  if (said.current.moved !== moved)
    said.current = { moved, at: play?.auto != null ? said.current.at : moved };
  return `${said.current.at}:${say?.n}`;
}

export function useScreen() {
  const { script, line, moved, play, peek } = useScreenUi();
  const manifest = useGame((s) => s.manifest);
  const stages = useMemo(() => (script ? playScript(script) : []), [script]);
  const shown = useShownStage(script, stages, line, moved, manifest, !!play);
  usePreloadStages(stages, manifest);
  const played = usePlayed(play, script, manifest);
  const peeked = usePlayedPeek(peek, script, stages, manifest);
  const { stage, cue, images } = screenOf(played, peeked, peek, shown);
  const choices = useMemo(() => (script ? choicesAt(script, line) : null), [script, line]);
  const say = script ? sayAt(script, stages, line, choices) : null;
  const sayKey = useSayKey(moved, play, say);

  return {
    script,
    line,
    manifest,
    layout: manifest?.layout ?? DEFAULT_LAYOUT,
    stage,
    cue,
    images,
    say,
    sayKey,
    choices,
    playing: !!play,
  };
}

/** The line in the textbox: the one at the cursor, or the last one before it (none after a `scene`, like the game's
 *  `window auto`). With choices on screen only the menu's own caption shows. */
export function sayAt(
  script: Script,
  stages: Stage[],
  line: number,
  choices: Choices | null,
): Say | null {
  const sayOf = (i: number): Say | null => {
    const p = script.parsed[i];
    // `extend` goes on in the voice of the line before
    return p?.kind === "say"
      ? {
          who: p.who === "extend" ? (stages[i - 1]?.speaker ?? null) : p.who,
          raw: script.lines[i].slice(p.from, p.to),
          n: i + 1,
        }
      : null;
  };
  if (choices) {
    // the menu's caption: a line said between `menu:` and its first choice
    const end = (choices.items[0]?.line ?? choices.menu + 1) - 1;
    for (let i = choices.menu; i < end; i++) {
      const s = sayOf(i);
      if (s) return s;
    }
    return null;
  }
  for (let i = Math.min(line, script.lines.length) - 1; i >= 0; i--) {
    const s = sayOf(i);
    if (s) return s;
    const p = script.parsed[i];
    if (p?.kind === "stmt" && p.stmt.kind === "scene") break;
  }
  return null;
}

/** The stage to show and the transitions to play getting there. Moving down the script plays what the lines passed
 *  over do (`with dissolve`, a fade, someone easing in); moving up just shows it. Changing a stage line in place (in
 *  its card) plays that line again, from the stage just before it. */
function useShownStage(
  script: Script | null,
  stages: Stage[],
  line: number,
  moved: number,
  manifest: Manifest | null,
  playing: boolean,
) {
  const reduce = useReducedMotion();
  const was = useRef(line);
  // read before the effect below moves it on: the line the cursor came from (while the fullscreen view plays, it plays
  // the steps; closing it shows its last line as it is)
  // only a move plays anything, not typing
  const cue = useMemoOn([moved, reduce, playing], () =>
    !reduce && !playing && script && line > was.current
      ? cueBetween(script, was.current, line, manifest)
      : STILL,
  );
  useEffect(() => {
    was.current = line;
  }, [line]);

  // the line at the cursor written again (its card): show the stage before it, then play it
  const text = script?.lines[line - 1];
  const [replay, setReplay] = useState<{ text: string; moved: number; cue: Cue | null } | null>(
    null,
  );
  const seen = useRef({ moved, text });
  // what the effect reads without running again on it
  const latest = useEffectEvent(() => ({ script, manifest, line, reduce }));
  useLayoutEffect(() => {
    const { script, manifest, line, reduce } = latest();
    const before = seen.current;
    seen.current = { moved, text };
    if (reduce || !script || text === undefined || before.moved !== moved || before.text === text)
      return;
    const p = script.parsed[line - 1];
    if (p?.kind !== "stmt" || !("with" in p.stmt) || !p.stmt.with) return;
    setReplay({ text, moved, cue: null });
    // long enough for what the line changes to have gone, so it comes back in
    const t = setTimeout(
      () => setReplay({ text, moved, cue: cueBetween(script, line - 1, line, manifest) }),
      40,
    );
    return () => clearTimeout(t);
  }, [moved, text]);

  const r = replay && replay.text === text && replay.moved === moved ? replay : null;
  if (r && !r.cue) return { stage: stages[line - 2] ?? EMPTY_STAGE, cue: STILL };
  return { stage: stages[line - 1] ?? EMPTY_STAGE, cue: r?.cue ?? cue };
}

/** A hovered transition (a card's peek): the stage before the card's line, then the line played with it. Each hover
 *  plays it once from the start. Null for any other peek. */
function usePlayedPeek(
  peek: Peek | null,
  script: Script | null,
  stages: Stage[],
  manifest: Manifest | null,
) {
  const reduce = useReducedMotion();
  const play = peek && "with" in peek && !reduce ? peek : null;
  const [cue, setCue] = useState<{ of: Peek; cue: Cue } | null>(null);
  const latest = useEffectEvent(() => ({ script, manifest }));
  useLayoutEffect(() => {
    const { script, manifest } = latest();
    if (!play || !script) return;
    // like a replay: long enough for what the line changes to have gone, so it comes back in
    const t = setTimeout(
      () => setCue({ of: play, cue: cueWith(script, play.line, play.with, manifest) }),
      40,
    );
    return () => clearTimeout(t);
  }, [play]);
  if (!play) return null;
  if (cue?.of !== play) return { stage: stages[play.line - 2] ?? EMPTY_STAGE, cue: STILL };
  return { stage: stages[play.line - 1] ?? EMPTY_STAGE, cue: cue.cue };
}

/** Reads the scene's backgrounds and sprites ahead, so moving the cursor shows them at once. */
function usePreloadStages(stages: Stage[], manifest: Manifest | null) {
  const spriteFile = useSpriteFiles();
  useEffect(() => {
    if (!manifest?.media) return;
    const files = new Set<string>();
    for (const st of stages) {
      const bg =
        st.background && st.background !== "black" ? manifest.imageFiles[st.background] : null;
      if (bg) files.add(bg);
      for (const sp of st.sprites) {
        const f = spriteFile(manifest, sp).file;
        if (f) files.add(f);
      }
    }
    preloadAssets(files);
  }, [stages, manifest, spriteFile]);
}
