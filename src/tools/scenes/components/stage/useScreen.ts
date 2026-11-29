import { useEffect, useLayoutEffect, useMemo, useRef, useState } from "react";
import { preloadAssets } from "@/shared/lib/assetUrl";
import { useGame, type Manifest } from "@/shared/lib/game";
import { DEFAULT_LAYOUT } from "@/shared/lib/gameLayout";
import { useReducedMotion } from "@/shared/ui/motion";
import { cueBetween, cueWith, STILL, type Cue } from "../../lib/motion";
import type { Script } from "../../lib/script";
import { EMPTY_STAGE, playScript, type Stage } from "../../lib/stage";
import { useSceneUi, type Peek } from "../../lib/ui";
import { spriteFile } from "./layers";

/** What the player sees at the line in focus: the stage (with the transitions played getting there, or an open card's
 *  hovered option), the line in the textbox and the choices on screen. The side Preview and the fullscreen view both
 *  show this. */
export type Say = { who: string | null; raw: string; n: number };
export type Choices = { menu: number; items: { line: number; text: string }[] };

export function useScreen() {
  const script = useSceneUi(s => s.script);
  const line = useSceneUi(s => s.line);
  const moved = useSceneUi(s => s.moved);
  const manifest = useGame(s => s.manifest);

  const stages = useMemo(() => (script ? playScript(script) : []), [script]);
  const shown = useShownStage(script, stages, line, moved, manifest);
  usePreloadStages(stages, manifest);
  // an open card's hovered option: a stage option shown as it would be (nothing plays), a transition played
  const peek = useSceneUi(s => s.peek);
  const played = usePlayedPeek(peek, script, stages, manifest);
  const stage = played?.stage ?? (peek && "stage" in peek ? { ...shown.stage, ...peek.stage } : shown.stage);
  const cue = played?.cue ?? (peek ? STILL : shown.cue);
  const images = peek && "images" in peek ? peek.images : undefined;
  const choices = useMemo(() => (script ? choicesAt(script, line) : null), [script, line]);
  const say = script ? sayAt(script, stages, line, choices) : null;
  return { script, line, moved, manifest, layout: manifest?.layout ?? DEFAULT_LAYOUT, stage, cue, images, say, choices };
}

/** The line in the textbox: the one at the cursor, or the last one before it (none after a `scene`, like the game's
 *  `window auto`). With choices on screen only the menu's own caption shows. */
function sayAt(script: Script, stages: Stage[], line: number, choices: Choices | null): Say | null {
  const sayOf = (i: number): Say | null => {
    const p = script.parsed[i];
    // `extend` goes on in the voice of the line before
    return p?.kind === "say" ? { who: p.who === "extend" ? stages[i - 1]?.speaker ?? null : p.who, raw: script.lines[i].slice(p.from, p.to), n: i + 1 } : null;
  };
  if (choices) {
    // the menu's caption: a line said between `menu:` and its first choice
    const end = (choices.items[0]?.line ?? choices.menu + 1) - 1;
    for (let i = choices.menu; i < end; i++) { const s = sayOf(i); if (s) return s; }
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

/** The choices on screen when the line in focus is a `menu:` or one of its choices: that menu's choices (1-based lines). */
export function choicesAt(script: Script, line: number): Choices | null {
  const at = script.parsed[line - 1];
  let menu = -1, indent = 0;
  if (at?.kind === "stmt" && at.stmt.kind === "menu") { menu = line - 1; indent = at.indent; }
  else if (at?.kind === "choice") {
    for (let i = line - 2; i >= 0; i--) {
      const p = script.parsed[i];
      if (p?.kind === "stmt" && p.stmt.kind === "menu" && p.indent < at.indent) { menu = i; indent = p.indent; break; }
    }
  }
  if (menu < 0) return null;
  const items: Choices["items"] = [];
  let level = -1;
  for (let i = menu + 1; i < script.parsed.length; i++) {
    const p = script.parsed[i];
    if (!p || p.kind === "blank" || p.kind === "comment") continue;
    if (p.indent <= indent) break;
    if (p.kind === "choice" && (level < 0 || p.indent === level)) {
      level = p.indent;
      items.push({ line: i + 1, text: script.lines[i].slice(p.from, p.to) });
    }
  }
  return { menu: menu + 1, items };
}

/** The stage to show and the transitions to play getting there. Moving down the script plays what the lines passed
 *  over do (`with dissolve`, a fade, someone easing in); moving up just shows it. Changing a stage line in place (in
 *  its card) plays that line again, from the stage just before it. */
function useShownStage(script: Script | null, stages: Stage[], line: number, moved: number, manifest: Manifest | null) {
  const reduce = useReducedMotion();
  const was = useRef(line);
  // read before the effect below moves it on: the line the cursor came from
  const cue = useMemo(() => (!reduce && script && line > was.current ? cueBetween(script, was.current, line, manifest) : STILL),
    [moved, reduce]);   // eslint-disable-line react-hooks/exhaustive-deps -- only a move plays anything, not typing
  useEffect(() => { was.current = line; }, [line]);

  // the line at the cursor written again (its card): show the stage before it, then play it
  const text = script?.lines[line - 1];
  const [replay, setReplay] = useState<{ text: string; moved: number; cue: Cue | null } | null>(null);
  const seen = useRef({ moved, text });
  useLayoutEffect(() => {
    const before = seen.current;
    seen.current = { moved, text };
    if (reduce || !script || text === undefined || before.moved !== moved || before.text === text) return;
    const p = script.parsed[line - 1];
    if (p?.kind !== "stmt" || !("with" in p.stmt) || !p.stmt.with) return;
    setReplay({ text, moved, cue: null });
    // long enough for what the line changes to have gone, so it comes back in
    const t = setTimeout(() => setReplay({ text, moved, cue: cueBetween(script, line - 1, line, manifest) }), 40);
    return () => clearTimeout(t);
  }, [moved, text]);   // eslint-disable-line react-hooks/exhaustive-deps

  const r = replay && replay.text === text && replay.moved === moved ? replay : null;
  if (r && !r.cue) return { stage: stages[line - 2] ?? EMPTY_STAGE, cue: STILL };
  return { stage: stages[line - 1] ?? EMPTY_STAGE, cue: r?.cue ?? cue };
}

/** A hovered transition (a card's peek): the stage before the card's line, then the line played with it. Each hover
 *  plays it once from the start. Null for any other peek. */
function usePlayedPeek(peek: Peek | null, script: Script | null, stages: Stage[], manifest: Manifest | null) {
  const reduce = useReducedMotion();
  const play = peek && "with" in peek && !reduce ? peek : null;
  const [cue, setCue] = useState<{ of: Peek; cue: Cue } | null>(null);
  useLayoutEffect(() => {
    if (!play || !script) return;
    // like a replay: long enough for what the line changes to have gone, so it comes back in
    const t = setTimeout(() => setCue({ of: play, cue: cueWith(script, play.line, play.with, manifest) }), 40);
    return () => clearTimeout(t);
  }, [play]);   // eslint-disable-line react-hooks/exhaustive-deps
  if (!play) return null;
  if (cue?.of !== play) return { stage: stages[play.line - 2] ?? EMPTY_STAGE, cue: STILL };
  return { stage: stages[play.line - 1] ?? EMPTY_STAGE, cue: cue.cue };
}

/** Reads the scene's backgrounds and sprites ahead, so moving the cursor shows them at once. */
export function usePreloadStages(stages: Stage[], manifest: Manifest | null) {
  useEffect(() => {
    if (!manifest?.media) return;
    const files = new Set<string>();
    for (const st of stages) {
      const bg = st.background && st.background !== "black" ? manifest.imageFiles[st.background] : null;
      if (bg) files.add(bg);
      for (const sp of st.sprites) { const f = spriteFile(manifest, sp); if (f) files.add(f); }
    }
    preloadAssets(files);
  }, [stages, manifest]);
}

