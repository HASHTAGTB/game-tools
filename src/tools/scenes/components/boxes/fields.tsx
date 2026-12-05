import { useEffect, useEffectEvent, useMemo, useState, type ReactNode } from "react";
import { characterOf } from "@/shared/lib/game";
import type { Manifest } from "@/shared/lib/manifest";
import { Chip } from "@game-tools/ui/chip";
import { fieldCls } from "@game-tools/ui/field";
import { parseValue, stepBy } from "../../lib/richtext";
import { look } from "../../lib/look";
import type { Script } from "../../lib/script";
import type { Stage } from "../../lib/stage";
import type { Stmt } from "../../lib/statements";
import { useKnownLabels } from "../../state";
import { BgPicker } from "./card/BgPicker";
import { DayPicker, TimePicker } from "./card/ClockPicker";
import { MusicPicker } from "./card/MusicPicker";
import { ShowPicker } from "./card/SpritePicker";
import { CardRow, NewName, TransitionStrip } from "./card/parts";
import { Segmented } from "@game-tools/ui/segmented";

/** The fields a stage card shows when it's open: a picker for the game's backgrounds, sprites, music and transitions
 *  (dashed: no file for it yet), "+" or the search for any other name. And the first values a new card gets. */

/** The first values of each kind of new card; `expression` and `hide` are null while nobody is on stage. */
type Defaults = Record<
  "scene" | "enter" | "play" | "stop" | "pov" | "date" | "time" | "pause" | "jump" | "phone",
  Stmt
> & { expression: Stmt | null; hide: Stmt | null };

export function defaults(
  stage: Stage,
  cast: string[],
  m: Manifest | null,
  script: Script,
  line: number,
): Defaults {
  const offstage =
    [...cast, ...Object.keys(m?.sprites ?? {})].find(
      (id) => !stage.sprites.some((s) => s.tag === id),
    ) ??
    cast[0] ??
    "";
  const speaking = (() => {
    for (let i = line - 1; i >= 0; i--) {
      const p = script.parsed[i];
      if (p?.kind === "say" && p.who) return p.who;
    }
    return null;
  })();
  const onstage = stage.sprites.find((s) => s.tag === speaking) ?? stage.sprites[0];
  const firstLook = (tag: string) => {
    const outfits = m?.sprites[tag];
    const outfit = outfits ? Object.keys(outfits)[0] : "casual";
    return [outfit, ...(outfits?.[outfit]?.[0]?.split(" ") ?? [])];
  };
  return {
    scene: {
      kind: "scene",
      image: stage.background ?? m?.backgrounds.find((b) => b !== "black") ?? "black",
      with: "dissolve",
    },
    enter: {
      kind: "show",
      tag: offstage,
      attrs: firstLook(offstage),
      at: "center",
      with: "dissolve",
    },
    expression: onstage
      ? {
          kind: "show",
          tag: onstage.tag,
          attrs: onstage.attrs.length ? onstage.attrs : firstLook(onstage.tag),
          with: "expr_change",
        }
      : null,
    hide: onstage ? { kind: "hide", tag: onstage.tag, with: "dissolve" } : null,
    play: { kind: "play", channel: "music", name: m?.music[0] ?? "casual", fadein: "2.0" },
    stop: { kind: "stop", channel: "music", fadeout: "2.0" },
    pov: { kind: "pov", who: stage.pov ?? cast.find((id) => characterOf(m, id)?.pov) ?? "satoru" },
    date: {
      kind: "date",
      date: stage.date ?? new Date().toISOString().slice(0, 10),
      time: stage.time ?? undefined,
    },
    time: { kind: "time", time: stage.time ?? "12:00" },
    pause: { kind: "pause", seconds: "1.0" },
    jump: { kind: "jump", target: "" },
    phone: { kind: "phone", action: "on" },
  };
}

/** The pause's seconds as a number you type (focused on open; Up/Down step it). It keeps what's typed while it's a
 *  different spelling of the same number (".3"), and follows the buttons. */
function SecondsField({
  seconds,
  set,
}: {
  seconds?: string;
  set: (s: string | undefined) => void;
}) {
  const [text, setText] = useState(seconds ? String(+seconds) : "");
  const follow = useEffectEvent((s?: string) => {
    if (parseValue(text) !== (s ? +s : null)) setText(s ? String(+s) : "");
  });
  useEffect(() => follow(seconds), [seconds]);
  const write = (t: string) => {
    setText(t);
    const v = parseValue(t);
    if (v !== null) set(String(v));
  };
  return (
    <input
      autoFocus
      data-enter-done
      value={text}
      placeholder="click"
      inputMode="decimal"
      aria-label="Seconds"
      size={5}
      onFocus={(e) => e.currentTarget.select()}
      onChange={(e) => write(e.target.value)}
      onKeyDown={(e) => {
        if (e.key === "ArrowUp" || e.key === "ArrowDown") {
          e.preventDefault();
          write(String(stepBy(parseValue(text) ?? 1, e.key === "ArrowUp" ? 1 : -1)));
        }
      }}
      className="w-16 rounded-md bg-paper/8 px-1.5 py-0.5 text-right font-sans text-base font-semibold text-paper tabular-nums outline-none focus:bg-paper/15"
    />
  );
}

type FieldsProps = {
  x: Stmt;
  set: (p: Partial<Stmt>) => void;
  cast: string[];
  m: Manifest | null;
  stage: Stage;
  script: Script;
  line: number;
};
type Of<K extends Stmt["kind"]> = Omit<FieldsProps, "x"> & { x: Extract<Stmt, { kind: K }> };

export function Fields(p: FieldsProps) {
  const { x } = p;
  switch (x.kind) {
    case "scene":
      return <SceneFields {...p} x={x} />;
    case "show":
      return <ShowFields {...p} x={x} />;
    case "hide":
      return <HideFields {...p} x={x} />;
    case "with":
      return <TransitionFor {...p} required />;
    case "play":
      return <PlayFields {...p} x={x} />;
    case "stop":
      return (
        <CardRow label="Fade out">
          <Fade value={x.fadeout} onChange={(fadeout) => p.set({ fadeout })} />
        </CardRow>
      );
    case "pov":
      return <PovFields {...p} x={x} />;
    case "date":
      return <DateFields {...p} x={x} />;
    case "time":
      return (
        <TimePicker
          time={x.time}
          onChange={(time) => p.set({ time })}
          before={p.stage.time}
          date={p.stage.date}
          autoFocus
        />
      );
    case "pause":
      return <PauseFields {...p} x={x} />;
    case "jump":
    case "call":
      return <JumpFields {...p} x={x} />;
    case "phone":
      return <PhoneFields {...p} x={x} />;
    default:
      return null;
  }
}

/** The transition strip of a statement that has `with` (`required`: a bare `with` line, never empty). */
function TransitionFor({ x, set, m, line, required }: FieldsProps & { required?: boolean }) {
  if (!("with" in x)) return null;
  return (
    <TransitionStrip
      value={x.with}
      onChange={(w) => set({ with: required ? (w ?? "dissolve") : w })}
      m={m}
      line={line}
      required={required}
    />
  );
}

function SceneFields(p: Of<"scene">) {
  const used = useMemo(() => usedInScript(p.script), [p.script]);
  return (
    <>
      <BgPicker
        image={p.x.image}
        onPick={(image) => p.set({ image })}
        m={p.m}
        stage={p.stage}
        inScene={used.backgrounds}
      />
      <TransitionFor {...p} />
    </>
  );
}

function ShowFields(p: Of<"show">) {
  return (
    <>
      <ShowPicker x={p.x} set={p.set} m={p.m} stage={p.stage} cast={p.cast} />
      <TransitionFor {...p} />
    </>
  );
}

function HideFields(p: Of<"hide">) {
  const { x, set, stage, m } = p;
  return (
    <>
      <CardRow label="Who">
        <People
          ids={uniq([...stage.sprites.map((s) => s.tag), x.tag])}
          value={x.tag}
          onPick={(tag) => set({ tag })}
          m={m}
        >
          <NewName
            label="Someone else (their image tag)"
            placeholder="image tag"
            onAdd={(tag) => set({ tag })}
          />
        </People>
      </CardRow>
      <TransitionFor {...p} />
    </>
  );
}

function PlayFields({ x, set, m, stage, script }: Of<"play">) {
  const used = useMemo(() => usedInScript(script), [script]);
  return (
    <>
      {x.channel === "music" ? (
        <MusicPicker
          name={x.name}
          onPick={(name) => set({ name })}
          m={m}
          before={stage.music}
          inScene={used.music}
        />
      ) : (
        <CardRow label="Sound">
          {/* written on Enter or leaving it, not on every key */}
          <input
            key={x.name}
            defaultValue={x.name}
            placeholder="sound name"
            aria-label="Sound"
            className={fieldCls}
            onBlur={(e) => {
              const n = e.target.value.trim();
              if (n && n !== x.name) set({ name: n });
            }}
            onKeyDown={(e) => {
              if (e.key === "Enter") e.currentTarget.blur();
            }}
          />
        </CardRow>
      )}
      <CardRow label="Fade in">
        <Fade value={x.fadein} onChange={(fadein) => set({ fadein })} />
      </CardRow>
    </>
  );
}

function PovFields({ x, set, m, cast }: Of<"pov">) {
  return (
    <CardRow label="Whose thoughts">
      <People
        ids={m?.characters.filter((c) => c.pov).map((c) => c.id) ?? cast}
        value={x.who}
        onPick={(who) => set({ who })}
        m={m}
      />
    </CardRow>
  );
}

function DateFields({ x, set, stage }: Of<"date">) {
  return (
    <>
      <DayPicker date={x.date} onChange={(date) => set({ date })} before={stage.date} />
      <CardRow
        label="Time"
        aside={
          <Segmented
            label="Time"
            value={x.time ? "set" : "none"}
            onChange={(v) => set({ time: v === "set" ? (stage.time ?? "12:00") : undefined })}
            options={[
              { value: "none", label: "keep the clock" },
              { value: "set", label: "set the clock" },
            ]}
          />
        }
      >
        {x.time ? (
          <TimePicker
            time={x.time}
            onChange={(time) => set({ time })}
            before={stage.time}
            date={x.date}
            sameDay={stage.date === x.date}
          />
        ) : (
          <p className="font-talk text-sm text-taupe">
            The clock stays at {stage.time ?? "what it was"}.
          </p>
        )}
      </CardRow>
    </>
  );
}

const PAUSES = ["0.1", "0.25", "0.5", "0.75", "1", "2"];

function PauseFields({ x, set }: Of<"pause">) {
  return (
    <CardRow label="How long">
      <div className="flex flex-wrap items-center gap-3">
        <SecondsField seconds={x.seconds} set={(seconds) => set({ seconds })} />
        <Segmented
          label="How long"
          value={x.seconds ? String(+x.seconds) : ""}
          onChange={(s) => set({ seconds: s || undefined })}
          options={[
            ...PAUSES.map((v) => ({ value: v, label: `${v}s` })),
            { value: "", label: "until a click" },
          ]}
        />
      </div>
    </CardRow>
  );
}

function JumpFields({ x, set, m }: Of<"jump" | "call">) {
  const labels = useKnownLabels();
  const all = [...(labels ?? m?.labels ?? [])].sort();
  return (
    <CardRow label="Label of the scene">
      <input
        autoFocus
        list="scene-labels"
        value={x.target}
        onChange={(e) => set({ target: e.target.value.trim() })}
        placeholder="sc_2025_04_07_mon"
        className={fieldCls}
      />
      <datalist id="scene-labels">
        {all.map((l) => (
          <option key={l} value={l} />
        ))}
      </datalist>
    </CardRow>
  );
}

function PhoneFields({ x, set }: Of<"phone">) {
  return (
    <>
      <CardRow label="The phone">
        <Segmented
          label="The phone"
          value={x.action}
          onChange={(a) => set(a === "off" ? { action: "off", thread: undefined } : { action: a })}
          options={[
            { value: "on", label: "comes out" },
            { value: "open", label: "opens a chat" },
            { value: "off", label: "goes away" },
          ]}
        />
      </CardRow>
      {x.action !== "off" && (
        <CardRow label={x.action === "open" ? "Chat" : "Chat it shows (optional)"}>
          <input
            value={x.thread ?? ""}
            onChange={(e) => set({ thread: e.target.value || undefined })}
            placeholder="sakari"
            className={fieldCls}
          />
        </CardRow>
      )}
    </>
  );
}

/** Characters as chips in their colour (hide: who goes; POV: whose thoughts). `children`: after the chips. */
function People({
  ids,
  value,
  onPick,
  m,
  children,
}: {
  ids: string[];
  value: string;
  onPick: (id: string) => void;
  m: Manifest | null;
  children?: ReactNode;
}) {
  return (
    <div className="flex flex-wrap items-center gap-1.5">
      {ids.map((id) => {
        const c = look(m, id);
        return (
          <Chip key={id} color={c.legible} pressed={id === value} onClick={() => onPick(id)}>
            {c.name}
          </Chip>
        );
      })}
      {children}
    </div>
  );
}

/** A fade's length: none, 1, 2 or 4 seconds, or "+" for any other. */
function Fade({ value, onChange }: { value?: string; onChange: (v: string | undefined) => void }) {
  const steps = ["1.0", "2.0", "4.0"];
  return (
    <Segmented
      label="Fade"
      value={value ?? ""}
      onChange={(v) => onChange(v || undefined)}
      options={[
        { value: "", label: "no" },
        ...[...steps, ...(value && !steps.includes(value) ? [value] : [])].map((v) => ({
          value: v,
          label: `${+v}s`,
        })),
      ]}
    >
      <NewName
        label="Another length (seconds)"
        placeholder="seconds"
        onAdd={(v) => {
          const n = parseFloat(v);
          if (n > 0) onChange(Number.isInteger(n) ? n.toFixed(1) : String(n));
        }}
      />
    </Segmented>
  );
}

const uniq = <T,>(xs: T[]) => [...new Set(xs)];

/** Names this scene already uses that the game may not have files for yet. */
function usedInScript(s: Script) {
  const backgrounds: string[] = [],
    music: string[] = [];
  for (const p of s.parsed) {
    if (p?.kind !== "stmt") continue;
    const x = p.stmt;
    if (x.kind === "scene") backgrounds.push(x.image);
    if (x.kind === "play" && x.channel === "music") music.push(x.name);
  }
  return { backgrounds: uniq(backgrounds), music };
}
