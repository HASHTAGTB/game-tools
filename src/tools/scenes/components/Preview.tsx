import { CalendarDays, Clock, Eye, Maximize2, Music, Wrench } from "lucide-react";
import { useMemo, useRef, useState, type CSSProperties } from "react";
import { boxLook, characterOf, useGame, type Manifest } from "@/shared/lib/game";
import { Button } from "@/shared/ui/button";
import { SayTab } from "@/shared/ui/say-tab";
import type { Problem } from "../lib/checks";
import { look } from "../lib/look";
import type { Stage } from "../lib/stage";
import { beatsOf } from "../lib/renpyText";
import { cursorTo, useSceneUi } from "../lib/ui";
import { useScenes } from "../state";
import { applyFixes, isLineFix } from "../lib/fixes";
import { FixButton } from "./problems";
import { ProblemRow, ProblemSummary } from "@/shared/ui/problems";
import { Crawled, useCrawl } from "./stage/crawl";
import { boxFrom, Fullscreen, stageFrom } from "./stage/Fullscreen";
import { GameChoices, GameScreen } from "./stage/GameScreen";
import { StageLayers } from "./stage/layers";
import { useScreen, type Say } from "./stage/useScreen";

/** Beside the script: what the player sees at the cursor (background, sprites, the textbox writing the line out with
 *  its pauses), and the scene's problems. The stage is the game's screen shrunk (./stage/GameScreen.tsx); the textbox
 *  sits under it here, narrower than the game's so its text stays readable. Clicking the stage opens it fullscreen. */
export function Preview() {
  const manifest = useGame(s => s.manifest);
  const loaded = useGame(s => s.loaded);
  const full = useSceneUi(s => s.full);
  const { stage, cue, images, say, choices, layout, moved, script } = useScreen();
  const screen = useRef<HTMLDivElement>(null);
  const box = useRef<HTMLDivElement>(null);

  const open = () => {
    if (!screen.current || !script) return;
    useSceneUi.setState({ full: { stage: stageFrom(screen.current), box: box.current ? boxFrom(box.current) : null } });
  };

  const bg = stage.background;
  const missing = !!bg && !!manifest?.media && !manifest.backgrounds.includes(bg);
  return (
    <div className="flex h-full min-h-0 flex-col gap-4 p-5">
      <div className="shrink-0 space-y-4">
        <div className="group relative">
          <GameScreen ref={screen} layout={layout} onClick={open} data-preview-screen
            className="cursor-zoom-in overflow-hidden rounded-lg border border-ink-line bg-black" style={{ visibility: full ? "hidden" : undefined }}>
            {!full && <>
              <StageLayers stage={stage} cue={cue} manifest={manifest} over={images} />
              {choices && <GameChoices choices={choices} layout={layout} onPick={l => cursorTo(l, useScenes.getState().mode === "live")} />}
            </>}
          </GameScreen>
          {bg && bg !== "black" && (
            <span className="pointer-events-none absolute left-3 top-2 max-w-[80%] truncate rounded bg-ink/70 px-1.5 py-0.5 font-talk text-xs text-paper/70 opacity-0 transition-opacity group-hover:opacity-100"
              title={missing ? `${bg} (no image in the game yet)` : bg}>
              {bg}{missing && " ·  no image yet"}
            </span>
          )}
          {!bg && <span className="pointer-events-none absolute inset-0 grid place-items-center font-talk text-sm text-taupe">No background yet</span>}
          <Maximize2 className="pointer-events-none absolute right-2.5 top-2.5 h-4 w-4 text-paper/80 opacity-0 drop-shadow transition-opacity group-hover:opacity-100" />
        </div>
        <Facts stage={stage} manifest={manifest} />
        <TextboxPreview ref={box} say={say} pov={stage.pov} manifest={manifest} restart={moved} wait={cue.length} cps={layout.cps} hidden={!!full} />
      </div>
      {loaded && !manifest && (
        <p className="shrink-0 rounded-lg border border-dashed border-ink-line p-3 font-talk text-sm text-taupe">
          No game found, so names, sprites and backgrounds can't be checked. The tools read it from
          <code className="text-bone"> renpy/game</code> in the story folder (browser storage has no game files).
        </p>
      )}
      <Problems />
      {full && <Fullscreen from={full} />}
    </div>
  );
}

function Facts({ stage, manifest }: { stage: Stage; manifest: Manifest | null }) {
  const d = stage.date && /^(\d{4})-(\d{2})-(\d{2})$/.exec(stage.date);
  const pov = stage.pov && look(manifest, stage.pov);
  const item = "flex items-center gap-1.5";
  return (
    <div className="flex flex-wrap gap-x-4 gap-y-1 font-talk text-sm text-taupe">
      <span className={item}><Eye className="h-3.5 w-3.5" />{pov ? <span style={{ color: pov.color }}>{pov.name}</span> : "no POV"}</span>
      <span className={item}><Music className="h-3.5 w-3.5" />{stage.music ?? "silence"}</span>
      {d && <span className={item}><CalendarDays className="h-3.5 w-3.5" />{`${d[3]}.${d[2]}.${d[1]}`}</span>}
      {stage.time && <span className={item}><Clock className="h-3.5 w-3.5" />{stage.time}</span>}
    </div>
  );
}

// ---------------------------------------------------------------- the textbox

/** The textbox under the side Preview: the speaker's colour, the POV's for narration, written out like the game does
 *  it (pauses included) each time the cursor moves to another line, once the transitions on the way (`wait` seconds)
 *  have played. Click to skip. Narrower than the game's, so the text is larger; the fullscreen view has the game's. */
const TextboxPreview = ({ ref, say, pov, manifest, restart, wait, cps, hidden }: {
  ref: React.Ref<HTMLDivElement>; say: Say | null; pov: string | null; manifest: Manifest | null; restart: number; wait: number; cps: number; hidden: boolean;
}) => {
  const beats = useMemo(() => (say ? beatsOf(say.raw, cps) : []), [say?.raw, cps]);   // eslint-disable-line react-hooks/exhaustive-deps
  const [shown, skip] = useCrawl(beats, `${restart}:${say?.n}`, wait);
  const speaker = say?.who ? characterOf(manifest, say.who) : null;
  // the narrator's box is the POV character's; someone speaking has theirs, or the game's plain one
  const look = say?.who ? boxLook(manifest, characterOf(manifest, say.who)?.box ? say.who : null) : boxLook(manifest, pov);
  const style = { "--char": look.color, "--pattern": look.pattern ? `url(${look.pattern})` : "none" } as CSSProperties;
  return (
    <div ref={ref} data-preview-box style={{ visibility: hidden ? "hidden" : undefined }}>
      <div className="flex h-8 items-end px-4">
        {speaker && <SayTab id={say!.who!} name={speaker.name} color={speaker.color ?? look.color} className="px-3.5 pb-1 pt-1.5 font-sans text-base font-bold leading-none" />}
        {say?.who && !speaker && <span className="say-tab px-3.5 pb-1 pt-1.5 font-sans text-base font-bold leading-none text-coral">{say.who}?</span>}
      </div>
      <div className="say-box" style={style} onClick={skip}>
        <p className="say-text min-h-24 whitespace-pre-wrap px-5 py-3.5 text-base leading-[1.7]">
          {say ? <Crawled beats={beats} shown={shown} /> : <span className="opacity-70">Put the cursor on a line to see it here.</span>}
        </p>
      </div>
    </div>
  );
};

// ---------------------------------------------------------------- problems

function Problems() {
  const problems = useSceneUi(s => s.problems);
  const [showNotes, setShowNotes] = useState(false);
  const real = problems.filter(p => p.severity !== "info");
  const notes = problems.filter(p => p.severity === "info");
  const list = showNotes ? problems : real;
  const go = (p: Problem) => {
    const v = useSceneUi.getState().view;
    if (!v) return;
    if (useScenes.getState().mode === "live") { useSceneUi.setState({ reveal: { line: p.line, at: Date.now() } }); return; }
    const L = v.state.doc.line(Math.min(p.line, v.state.doc.lines));
    v.dispatch({ selection: { anchor: L.from + (p.from ?? L.length) }, scrollIntoView: true });
    v.focus();
  };
  const fixable = real.filter(isLineFix);
  return (
    <section className="flex min-h-0 flex-1 flex-col">
      <div className="mb-2 flex shrink-0 items-baseline gap-3">
        <h2 className="font-sans text-lg text-paper">Checks</h2>
        <ProblemSummary real={real.length} notes={notes.length} notesLabel="missing art" showNotes={showNotes} onShowNotes={setShowNotes} />
        {fixable.length > 1 && (
          <Button size="sm" variant="quiet" className="ml-auto" onClick={() => { const v = useSceneUi.getState().view; if (v) applyFixes(v, fixable); }}>
            <Wrench className="h-3.5 w-3.5" />Fix all {fixable.length}
          </Button>
        )}
      </div>
      <ul className="-mx-2 min-h-0 flex-1 overflow-y-auto">
        {list.map((p, i) => (
          <ProblemRow key={i} level={p.severity} onGo={() => go(p)} prefix={p.line}
            action={<FixButton view={useSceneUi.getState().view} problem={p} className="shrink-0" />}>
            {p.message}
          </ProblemRow>
        ))}
      </ul>
    </section>
  );
}
