import type { CSSProperties } from "react";
import { characterOf, useGame } from "@/shared/lib/game";
import { DEFAULT_LAYOUT } from "@/shared/lib/gameLayout";
import { useMotionValue } from "@game-tools/ui/motion";
import { STILL } from "../../lib/motion";
import { choicesAt, firstStop } from "../../lib/playback";
import { beatsOf } from "../../lib/renpyText";
import type { Script } from "../../lib/script";
import { playScript, stageAlong } from "../../lib/stage";
import { GameChoices, GameScreen, GameTextbox, sayLook } from "./GameScreen";
import { StageLayers } from "./layers";
import { sayAt } from "./useScreen";

/** What the game shows first when it's started at `line`: the Play view has it until the game is there. The textbox is
 *  still empty, as the game writes the line out itself; a menu's caption is all there, as in the game. */
export function StartStill({ script, line }: { script: Script; line: number }) {
  const manifest = useGame((s) => s.manifest);
  const shown = useMotionValue(1);
  const layout = manifest?.layout ?? DEFAULT_LAYOUT;
  const { path, stops } = firstStop(script, line);
  // the phone isn't drawn here yet, and a stand-in for it would only flash up
  const stage = { ...stageAlong(script, path), phone: false };
  const at = (path.at(-1) ?? 0) + 1;
  const choices = stops ? choicesAt(script, at) : null;
  const say = stops ? sayAt(script, playScript(script), at, choices) : null;
  const beats = say ? beatsOf(say.raw, layout.cps) : [];
  // the textbox in the game's own colour; the Preview's is a little darker, more so without a pattern
  const plain =
    sayLook(say, stage.pov, manifest).style["--pattern" as keyof CSSProperties] === "none";
  const colours = { "--tone": "100%", ...(plain && { "--pattern-shade": 0 }) } as CSSProperties;
  return (
    <GameScreen layout={layout} style={colours}>
      <StageLayers stage={stage} cue={STILL} manifest={manifest} asGame />
      {choices && <GameChoices choices={choices} layout={layout} />}
      <GameTextbox
        say={say}
        pov={stage.pov}
        manifest={manifest}
        layout={layout}
        crawl={{ beats, shown: choices ? Infinity : 0, done: true, next: () => false }}
        from={null}
        p={shown}
        color={say?.who && !characterOf(manifest, say.who)?.box ? layout.plainBox : undefined}
      />
    </GameScreen>
  );
}
