import { CalendarDays, Clock, Eye, Maximize2, Music, Trash2, Wrench } from "lucide-react";
import { useRef, useState, type CSSProperties } from "react";
import { useGame } from "@/shared/lib/game";
import type { Manifest } from "@/shared/lib/manifest";
import { Button } from "@game-tools/ui/button";
import { IconButton } from "@game-tools/ui/icon-button";
import { ProblemRow, ProblemSummary } from "@game-tools/ui/problems";
import type { Problem } from "../lib/checks";
import { applyFixes, isLineFix } from "../lib/fixes";
import { look } from "../lib/look";
import { dropNeeded, neededRows, useNeededNames } from "../lib/needed";
import type { Stage } from "../lib/stage";
import { cursorTo, playFrom, useSceneUi } from "../lib/ui";
import { useScenes } from "../state";
import { FixButton } from "./problems";
import { Crawled, useCrawl, type Crawl } from "./stage/crawl";
import { Fullscreen } from "./stage/Fullscreen";
import { GameChoices, GameScreen, NameTab, sayLook } from "./stage/GameScreen";
import { StageLayers } from "./stage/layers";
import { measureSide, type SideLook } from "./stage/morph";
import { useScreen, type Say } from "./stage/useScreen";

/** Beside the script: what the player sees at the cursor (background, sprites, the textbox writing the line out with
 *  its pauses), and the scene's problems. The stage is the game's screen shrunk (./stage/GameScreen.tsx); the textbox
 *  sits under it here, narrower than the game's so its text stays readable. Clicking the stage opens it fullscreen,
 *  playing the scene like the game (./stage/Fullscreen.tsx); what's on screen and the text crawl are worked out here
 *  once, for both. */
export function Preview() {
  const loaded = useGame((s) => s.loaded);
  const screen = useScreen();
  const { stage, cue, images, say, sayKey, choices, layout, manifest, script, line, playing } =
    screen;
  const crawl = useCrawl(say, layout.cps, sayKey, cue.length, playing);
  const screenEl = useRef<HTMLDivElement>(null);
  const boxEl = useRef<HTMLDivElement>(null);
  const measure = () =>
    screenEl.current ? measureSide(screenEl.current, boxEl.current, layout) : null;
  const [from, setFrom] = useState<SideLook | null>(null);

  const open = () => {
    const at = measure();
    if (!at || !script) return;
    setFrom(at);
    playFrom(line);
  };

  const bg = stage.background;
  const missing = !!bg && !!manifest?.media && !manifest.backgrounds.includes(bg);
  // while the fullscreen view is open, it stands in for these (and morphs back into them)
  const away = playing ? { visibility: "hidden" as const } : undefined;
  return (
    <div className="flex h-full min-h-0 flex-col gap-4 p-5">
      <div className="shrink-0 space-y-4">
        <div className="group relative" style={away}>
          <GameScreen
            ref={screenEl}
            layout={layout}
            onClick={open}
            className="cursor-zoom-in overflow-hidden rounded-lg border border-ink-line bg-black"
          >
            <StageLayers stage={stage} cue={cue} manifest={manifest} over={images} marks />
            {choices && (
              <GameChoices
                choices={choices}
                layout={layout}
                onPick={(l) => cursorTo(l, useScenes.getState().mode === "live")}
              />
            )}
          </GameScreen>
          {bg && bg !== "black" && (
            <span
              className="pointer-events-none absolute left-3 top-2 max-w-[80%] truncate rounded bg-ink/70 px-1.5 py-0.5 font-talk text-xs text-paper/70 opacity-0 transition-opacity group-hover:opacity-100"
              title={missing ? `${bg} (no image in the game yet)` : bg}
            >
              {bg}
              {missing && " ·  no image yet"}
            </span>
          )}
          {!bg && (
            <span className="pointer-events-none absolute inset-0 grid place-items-center font-talk text-sm text-taupe">
              No background yet
            </span>
          )}
          <Maximize2 className="pointer-events-none absolute right-2.5 top-2.5 h-4 w-4 text-paper/80 opacity-0 drop-shadow transition-opacity group-hover:opacity-100" />
        </div>
        <Facts stage={stage} manifest={manifest} />
        <TextboxPreview
          ref={boxEl}
          say={say}
          pov={stage.pov}
          manifest={manifest}
          crawl={crawl}
          style={away}
        />
      </div>
      {loaded && !manifest && (
        <p className="shrink-0 rounded-lg border border-dashed border-ink-line p-3 font-talk text-sm text-taupe">
          No game found, so names, sprites and backgrounds can't be checked. The tools read it from
          <code className="text-bone"> renpy/game</code> in the story folder (browser storage has no
          game files).
        </p>
      )}
      <Problems />
      {playing && from && (
        <Fullscreen screen={screen} crawl={crawl} from={from} measure={measure} />
      )}
    </div>
  );
}

function Facts({ stage, manifest }: { stage: Stage; manifest: Manifest | null }) {
  const d = stage.date && /^(\d{4})-(\d{2})-(\d{2})$/.exec(stage.date);
  const pov = stage.pov && look(manifest, stage.pov);
  const item = "flex items-center gap-1.5";
  return (
    <div className="flex flex-wrap gap-x-4 gap-y-1 font-talk text-sm text-taupe">
      <span className={item}>
        <Eye className="h-3.5 w-3.5" />
        {pov ? <span style={{ color: pov.color }}>{pov.name}</span> : "no POV"}
      </span>
      <span className={item}>
        <Music className="h-3.5 w-3.5" />
        {stage.music ?? "silence"}
      </span>
      {d && (
        <span className={item}>
          <CalendarDays className="h-3.5 w-3.5" />
          {`${d[3]}.${d[2]}.${d[1]}`}
        </span>
      )}
      {stage.time && (
        <span className={item}>
          <Clock className="h-3.5 w-3.5" />
          {stage.time}
        </span>
      )}
    </div>
  );
}

// ---------------------------------------------------------------- the textbox

/** The textbox under the side Preview: the speaker's colour, the POV's for narration, the line written out by `crawl`
 *  (pauses included; click to skip). Narrower than the game's, so the text is larger; the fullscreen view has the
 *  game's. */
function TextboxPreview({
  ref,
  say,
  pov,
  manifest,
  crawl,
  style,
}: {
  ref: React.Ref<HTMLDivElement>;
  say: Say | null;
  pov: string | null;
  manifest: Manifest | null;
  crawl: Crawl;
  style?: CSSProperties;
}) {
  const lk = sayLook(say, pov, manifest);
  return (
    <div ref={ref} style={style}>
      <div className="flex h-8 items-end px-4">
        {say && (
          <NameTab
            say={say}
            look={lk}
            className="px-3.5 pb-1 pt-1.5 font-sans text-base font-bold leading-none"
          />
        )}
      </div>
      <div className="say-box" style={lk.style} onClick={crawl.next}>
        <p className="say-text min-h-24 whitespace-pre-wrap px-5 py-3.5 text-base leading-[1.7]">
          {say ? (
            <Crawled crawl={crawl} />
          ) : (
            <span className="opacity-70">Put the cursor on a line to see it here.</span>
          )}
        </p>
      </div>
    </div>
  );
}

// ---------------------------------------------------------------- problems

const NEEDED_KIND = { background: "bg", music: "music", sprite: "sprite" } as const;

function Problems() {
  const problems = useSceneUi((s) => s.problems);
  const [showNotes, setShowNotes] = useState(false);
  const real = problems.filter((p) => p.severity !== "info");
  const notes = problems.filter((p) => p.severity === "info");
  const list = showNotes ? problems : real;
  const go = (p: Problem) => {
    const v = useSceneUi.getState().view;
    if (!v) return;
    if (useScenes.getState().mode === "live") {
      useSceneUi.setState({ reveal: { line: p.line, at: Date.now() } });
      return;
    }
    const L = v.state.doc.line(Math.min(p.line, v.state.doc.lines));
    v.dispatch({ selection: { anchor: L.from + (p.from ?? L.length) }, scrollIntoView: true });
    v.focus();
  };
  const fixable = real.filter(isLineFix);
  const needed = useNeededNames();
  const manifest = useGame((g) => g.manifest);
  const neededAll = neededRows(needed, manifest);
  // without the game's media every name looks missing: listed (to drop), but not counted as missing art
  const media = !!manifest?.media;
  const wanted = showNotes ? neededAll : [];
  return (
    <section className="flex min-h-0 flex-1 flex-col">
      <div className="mb-2 flex shrink-0 items-baseline gap-3">
        <h2 className="font-sans text-lg text-paper">Checks</h2>
        <ProblemSummary
          real={real.length}
          notes={notes.length + (media ? neededAll.length : 0)}
          notesLabel="missing art"
          showNotes={showNotes}
          onShowNotes={setShowNotes}
        />
        {fixable.length > 1 && (
          <Button
            size="sm"
            variant="quiet"
            className="ml-auto"
            onClick={() => {
              const v = useSceneUi.getState().view;
              if (v) applyFixes(v, fixable);
            }}
          >
            <Wrench className="h-3.5 w-3.5" />
            Fix all {fixable.length}
          </Button>
        )}
      </div>
      <ul className="-mx-2 min-h-0 flex-1 overflow-y-auto">
        {list.map((p, i) => (
          <ProblemRow
            key={i}
            level={p.severity}
            onGo={() => go(p)}
            prefix={p.line}
            action={
              <FixButton view={useSceneUi.getState().view} problem={p} className="shrink-0" />
            }
          >
            {p.message}
          </ProblemRow>
        ))}
        {wanted.length > 0 && (
          <li className="px-2 pb-1 pt-3 font-talk text-xs text-taupe">
            {media
              ? "Named in the cards, no file yet (every scene)"
              : "Named in the cards (every scene; no game media here to check them against)"}
          </li>
        )}
        {wanted.map((w) => (
          <ProblemRow
            key={w.key}
            level="info"
            prefix={NEEDED_KIND[w.name.kind]}
            action={
              <IconButton
                icon={Trash2}
                size="sm"
                tone="danger"
                label="Not needed any more"
                className="-my-1 opacity-0 focus-visible:opacity-100 [li:hover_&]:opacity-100"
                onClick={() => void dropNeeded(w.name)}
              />
            }
          >
            {w.label}
          </ProblemRow>
        ))}
      </ul>
    </section>
  );
}
