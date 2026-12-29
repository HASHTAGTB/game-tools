import { useEffect, useRef, useState } from "react";
import { ArrowDown, ArrowUp, Trash2, Undo2 } from "lucide-react";
import { fieldCls, Field, TextInput } from "@game-tools/ui/field";
import { IconButton } from "@game-tools/ui/icon-button";
import { Section } from "@game-tools/ui/section";
import { Select } from "@game-tools/ui/select";
import { Switch } from "@game-tools/ui/switch";
import { usePick } from "@/shared/lib/usePick";
import { plural } from "@/shared/lib/utils";
import { useTrash, type Open } from "../state";
import { linkTo, moveLevel, removeLevel, removeSelected, setBoss } from "./actions";
import { gridOf, useGameCode } from "./game";
import {
  become,
  isIcon,
  isProgram,
  nameOf,
  numberOf,
  snap,
  versionOf,
  type Blatt,
  type Ding,
  type Level,
} from "./level";
import { fitIn, holeAt, moveBorder, moveEnd } from "./moves";

/** The right column, only there while something is selected (TrashGames passes `asideOpen`): what can be set on it. */

const edit = (fn: (l: Level) => void, key?: string) => useTrash.getState().edit(fn, key);

/** A whole number, taken over on Enter or when the field is left. */
function NumberField({
  label,
  value,
  onChange,
}: {
  label: string;
  value: number;
  onChange: (v: number) => void;
}) {
  const [text, setText] = useState(String(value));
  useEffect(() => setText(String(value)), [value]);
  const commit = () => {
    const v = Math.round(Number(text));
    if (text.trim() && Number.isFinite(v) && v !== value) onChange(v);
    // what it became comes back as `value`: not always what was typed
    setText(String(value));
  };
  return (
    <Field label={label}>
      <input
        aria-label={label}
        inputMode="numeric"
        value={text}
        onChange={(e) => setText(e.target.value)}
        onBlur={commit}
        onKeyDown={(e) => {
          if (e.key === "Enter") commit();
        }}
        className={fieldCls}
      />
    </Field>
  );
}

const Toggle = ({
  label,
  checked,
  onChange,
}: {
  label: string;
  checked: boolean;
  onChange: (v: boolean) => void;
}) => (
  <label className="flex items-center gap-2.5 font-talk text-sm text-bone">
    <Switch checked={checked} onCheckedChange={onChange} />
    {label}
  </label>
);

export function Panel({ open }: { open: Open }) {
  const now = useTrash((s) => s.selection);
  // while it slides shut it keeps what it had
  const last = useRef(now);
  useEffect(() => {
    if (now.length) last.current = now;
  }, [now]);
  const selection = now.length ? now : last.current;
  return (
    <div key={selection.join(" ")} className="min-h-0 flex-1 overflow-y-auto px-5 py-6">
      <Selected open={open} selection={selection} />
    </div>
  );
}

function Selected({ open, selection }: { open: Open; selection: readonly string[] }) {
  const { level } = open;
  if (selection.length > 1)
    return <Section title={plural(selection.length, "thing")} actions={<Remove />} />;
  const one = selection[0] ?? "";
  const ding = level.dinge.find((d) => d.id === one);
  if (ding) return <DingPanel open={open} ding={ding} />;
  const file = level.dateien.find((b) => b.id === one);
  if (file) return <FilePanel open={open} file={file} />;
  const [kind, i] = one.split(":");
  if (kind === "hole") return <HolePanel open={open} i={Number(i)} />;
  if (kind === "world") return <WorldPanel open={open} i={Number(i)} />;
  return one === "end" ? <LevelPanel open={open} /> : null;
}

const Remove = () => (
  <IconButton icon={Trash2} label="Delete" kbd="Del" tone="danger" onClick={removeSelected} />
);

/** Windows by name and place, for a list to pick from. */
const windowOptions = (level: Level, not?: string) => [
  { value: "", label: "none" },
  ...level.dinge
    .filter((d) => !isIcon(d) && d.id !== not)
    .sort((a, b) => a.x - b.x)
    .map((d) => ({ value: d.id, label: nameOf(d), hint: `at ${d.x}` })),
];

/** Changes one thing in the way that it fits afterwards: not half in the boss room, not outside the level. */
const editFitting = <T extends "dinge" | "dateien">(
  { room }: Open,
  list: T,
  id: string,
  fn: (t: Level[T][number]) => void,
) =>
  edit((l) => {
    const t = l[list].find((x) => x.id === id);
    if (!t) return;
    fn(t);
    fitIn(t, l, room, useGameCode.getState().catalog!);
  });

/** `move`: like `set`, for what changes its place. */
function Place({
  t,
  move,
  set,
}: {
  t: Ding | Blatt;
  move: (fn: (t: Ding | Blatt) => void) => void;
  set: (fn: (t: Ding | Blatt) => void) => void;
}) {
  return (
    <div className="grid grid-cols-2 gap-3">
      <NumberField
        label="From the left"
        value={t.x}
        onChange={(v) =>
          move((n) => {
            n.x = Math.max(0, v);
          })
        }
      />
      <NumberField
        label="Above the taskbar"
        value={t.hoch}
        onChange={(v) =>
          set((n) => {
            n.hoch = Math.max(0, v);
          })
        }
      />
    </div>
  );
}

/** What a window with this picture does in the game, if the version has that yet. */
const DOES: Record<string, string> = {
  Minen: "Blows up",
  Rechner: "Counts the files",
  Kopieren: "Travels while it copies",
};

function DingPanel({ open, ding }: { open: Open; ding: Ding }) {
  const { level, version } = open;
  const program = version.teile.find((t) => t.bild === ding.bild && isProgram(t))?.art;
  const windows = version.teile.filter((t) => t.art === "Fenster");
  const set = (fn: (d: Ding) => void, key?: string) =>
    edit((l) => {
      const d = l.dinge.find((x) => x.id === ding.id);
      if (d) fn(d);
    }, key);
  const fitting = (fn: (d: Ding) => void) => editFitting(open, "dinge", ding.id, fn);
  /** A setting that's left out while it's the normal one (small files, small diffs). */
  const flag = (name: "offen" | "haengt" | "sichtbar", normal: boolean) => ({
    checked: ding[name] ?? normal,
    onChange: (v: boolean) =>
      set((d) => {
        if (v === normal) delete d[name];
        else d[name] = v;
      }),
  });
  const comment = (name: "wert" | "landen") => (v: string) =>
    set((d) => {
      if (v) d[name] = v;
      else delete d[name];
    }, `${name}:${ding.id}`);
  return (
    <Section title={nameOf(ding)} actions={<Remove />}>
      <div className="mt-5 space-y-5">
        <Place t={ding} move={fitting} set={(fn) => set(fn)} />
        {!isIcon(ding) && (
          <Field label="Picture">
            <Select
              variant="field"
              label="Picture"
              value={String(ding.bild)}
              options={windows.map((w) => ({ value: String(w.bild), label: nameOf(w) }))}
              onChange={(v) => {
                const bild = Number(v);
                const art = version.teile.find((t) => t.bild === bild && isProgram(t))?.art;
                fitting((d) => become(d, art ?? "Fenster", bild));
              }}
            />
          </Field>
        )}
        {program && !isIcon(ding) && (
          <Toggle
            label={DOES[program] ?? program}
            checked={isProgram(ding)}
            onChange={(on) => fitting((d) => become(d, on ? program : "Fenster", d.bild))}
          />
        )}
        {ding.art === "Kopieren" && (
          <NumberField
            label="Travels this far"
            value={ding.weit ?? 0}
            onChange={(v) =>
              fitting((d) => {
                d.weit = Math.max(3, snap(v));
              })
            }
          />
        )}
        {version.kann.includes("x") && !isIcon(ding) && (
          <>
            <Field label="Its X opens">
              <Select
                variant="field"
                label="Its X opens"
                value={ding.folgt ?? ""}
                options={windowOptions(level, ding.id)}
                onChange={(to) => {
                  if (to) linkTo(ding.id, to);
                  else if (ding.folgt) linkTo(ding.id, ding.folgt);
                }}
              />
            </Field>
            <Toggle label="Open at the start" {...flag("offen", true)} />
          </>
        )}
        {ding.art === "BugIcon" && <Toggle label="Hangs upside down" {...flag("haengt", false)} />}
        <Toggle label="Can be seen" {...flag("sichtbar", true)} />
        <Field label="Comment on its height">
          <TextInput value={ding.wert ?? ""} placeholder="vorher 510" onChange={comment("wert")} />
        </Field>
        <Field label="Comment on landing there">
          <TextInput
            value={ding.landen ?? ""}
            placeholder="copy paste, stimmt aber"
            onChange={comment("landen")}
          />
        </Field>
      </div>
    </Section>
  );
}

function FilePanel({ open, file }: { open: Open; file: Blatt }) {
  const set = (fn: (b: Blatt) => void) =>
    edit((l) => {
      const b = l.dateien.find((x) => x.id === file.id);
      if (b) fn(b);
    });
  return (
    <Section title="Datei" actions={<Remove />}>
      <div className="mt-5 space-y-5">
        <Place t={file} move={(fn) => editFitting(open, "dateien", file.id, fn)} set={set} />
        <Field label="Behind">
          <Select
            variant="field"
            label="Behind"
            value={file.hinter ?? ""}
            options={windowOptions(open.level)}
            onChange={(v) =>
              set((b) => {
                if (v) b.hinter = v;
                else delete b.hinter;
              })
            }
          />
        </Field>
      </div>
    </Section>
  );
}

function HolePanel({ open: { level, room }, i }: { open: Open; i: number }) {
  const hole = level.loecher[i];
  if (!hole) return null;
  const set = (side: 0 | 1) => (v: number) =>
    edit((l) => {
      const typed: [number, number] = [...l.loecher[i]];
      typed[side] = v;
      const next = holeAt(typed, l, room, false);
      if (next[1] - next[0] >= 60) l.loecher[i] = next;
    });
  return (
    <Section title="Hole" note={`${hole[1] - hole[0]} px`} actions={<Remove />}>
      <div className="mt-5 grid grid-cols-2 gap-3">
        <NumberField label="From" value={hole[0]} onChange={set(0)} />
        <NumberField label="To" value={hole[1]} onChange={set(1)} />
      </div>
    </Section>
  );
}

function WorldPanel({ open: { level, room }, i }: { open: Open; i: number }) {
  const looks = useGameCode((s) => s.catalog!.looks);
  const world = level.welten[i];
  if (!world) return null;
  const [from, look] = world;
  return (
    <Section title={looks[look]?.name ?? look}>
      <div className="mt-5">
        <NumberField
          label="Begins at"
          value={from}
          onChange={(v) => edit((l) => moveBorder(l, i, v, room))}
        />
      </div>
    </Section>
  );
}

function LevelPanel({ open: { id, level, version, room, boss } }: { open: Open }) {
  const { files, dropOwn } = usePick(useTrash, "files", "dropOwn");
  const catalog = useGameCode((s) => s.catalog)!;
  const { bosse, versionen } = catalog;
  const grid = gridOf(files);
  const nr = numberOf(id);
  const several = version.kann.includes("mehrere_level");
  const count = Object.keys(grid).filter((x) => versionOf(x) === version.name).length;
  const [source, before] = grid[id].quellen;
  const from = versionen.find((v) => v.name === versionOf(before ?? ""));
  return (
    <Section
      title={several ? `Level ${nr}` : "Level"}
      actions={
        <>
          {source === id && from && (
            <IconButton
              icon={Undo2}
              label={`Use the one of “${from.titel}” again`}
              onClick={() => dropOwn(id)}
            />
          )}
          {nr > 1 && (
            <IconButton icon={ArrowUp} label="Earlier" onClick={() => moveLevel(id, -1)} />
          )}
          {nr < count && (
            <IconButton icon={ArrowDown} label="Later" onClick={() => moveLevel(id, 1)} />
          )}
          {count > 1 && (
            <IconButton
              icon={Trash2}
              label="Delete this level"
              tone="danger"
              onClick={() => removeLevel(id)}
            />
          )}
        </>
      }
    >
      <div className="mt-5 space-y-5">
        {several && (
          <Field label="Boss">
            <Select
              variant="field"
              label="Boss"
              value={boss}
              options={bosse.map((b) => ({ value: b.name, label: b.titel }))}
              onChange={(b) => setBoss(id, b)}
            />
          </Field>
        )}
        <NumberField
          label="Length"
          value={level.ende}
          onChange={(v) => edit((l) => moveEnd(l, l, snap(v), room, catalog))}
        />
      </div>
    </Section>
  );
}
