import { useRef } from "react";
import {
  ArrowLeft,
  ArrowRight,
  ChevronLeft,
  ChevronRight,
  Eye,
  NotebookText,
  Trash2,
  X,
} from "lucide-react";
import { cn } from "@game-tools/ui/cn";
import { Button } from "@game-tools/ui/button";
import { Confirm } from "@game-tools/ui/confirm";
import { IconButton } from "@game-tools/ui/icon-button";
import { fade, m, spring } from "@game-tools/ui/motion";
import { Section } from "@game-tools/ui/section";
import { removeEvent } from "../lib/actions";
import { deletionOf } from "../lib/deletion";
import { visible } from "../lib/colors";
import { allEvents, castOf, findEvent, moveEvent, orderBetween, threadsOf } from "../lib/model";
import { nav } from "../lib/nav";
import { useTimeline, type Selection } from "../state";
import { catKey, itemsOf, pickPatch, setIds } from "../lib/dims";
import { NO_FILTER } from "../lib/types";
import { usePick } from "@/shared/lib/usePick";
import { AutoText, ColorInput, Field, TextInput } from "@game-tools/ui/field";
import { Select } from "@game-tools/ui/select";
import { AliasField, ChipPicker } from "./fields";
import { DEFAULT_COLOR } from "@/shared/lib/colors";

/** Only open while something is picked (Timeline passes `asideOpen`). While it slides shut it keeps showing what
 *  was picked last, instead of going blank. */
export function Inspector() {
  const picked = useTimeline((s) => s.selection);
  const last = useRef(picked);
  if (picked) last.current = picked;
  const sel = last.current;
  return (
    <div className="min-h-0 flex-1 overflow-y-auto px-5 py-6">
      {/* a new panel slides in a little, so it's clear the panel now shows something else */}
      <m.div
        key={sel ? `${sel.kind}:${sel.cat ?? ""}:${sel.id}` : "none"}
        initial={{ opacity: 0, x: 10 }}
        animate={{ opacity: 1, x: 0 }}
        transition={{ ...spring.snappy, opacity: fade.in }}
      >
        {sel && <Panel sel={sel} />}
      </m.div>
    </div>
  );
}

const PANELS: Record<Kind, (p: { id: string; cat: string }) => React.ReactNode> = {
  event: EventPanel,
  chapter: ChapterPanel,
  thread: ThreadPanel,
  view: ViewPanel,
  char: CharPanel,
  item: ItemPanel,
  category: CategoryPanel,
};

/** The panel for what's picked. */
function Panel({ sel }: { sel: NonNullable<Selection> }) {
  const Of = PANELS[sel.kind];
  return <Of id={sel.id} cat={sel.cat ?? ""} />;
}

type Kind = NonNullable<Selection>["kind"];

/** The trash button of a panel: asks, then deletes (deletion.ts, the same as the sidebar's rows). */
function DeleteButton({ sel }: { sel: NonNullable<Selection> }) {
  const del = deletionOf(sel);
  if (!del) return null;
  return (
    <Confirm label={del.confirm} message={del.message} onConfirm={del.run}>
      <IconButton icon={Trash2} label={del.label} tone="danger" />
    </Confirm>
  );
}

function Close() {
  const select = useTimeline((s) => s.select);
  return <IconButton icon={X} label="Close" kbd="Esc" onClick={() => select(null)} />;
}

function EventPanel({ id }: { id: string }) {
  const { doc, edit, select } = usePick(useTimeline, "doc", "edit", "select");
  const f = findEvent(doc.chapters, id);
  if (!f) return null;
  const { event, chapter } = f;
  const cast = castOf(doc.roster, doc.chapters);
  const threads = threadsOf(doc.threads, doc.chapters);
  const set = (fn: (e: typeof event) => void, key?: string) =>
    edit((d) => {
      const x = findEvent(d.chapters, id);
      if (x) fn(x.event);
    }, key);
  const titleOf = (eid: string) => findEvent(doc.chapters, eid)?.event.title || "(untitled)";
  const incoming = allEvents(doc.chapters).flatMap(({ event: e }) =>
    (e.links ?? []).filter((l) => l.to === id).map((l) => ({ from: e, label: l.label })),
  );
  const go = (eid: string) => {
    select({ kind: "event", id: eid });
    nav.toEvent(eid);
  };
  const colName = (i: number) => chapter.columns[i] || `Column ${i + 1}`;

  return (
    <div className="space-y-5">
      <Section
        title="Event"
        actions={
          <>
            <IconButton
              icon={Trash2}
              label="Delete event"
              kbd="Del"
              tone="danger"
              onClick={() => removeEvent(id)}
            />
            <Close />
          </>
        }
      />

      <AutoText
        key={id}
        value={event.title}
        autoFocus={!event.title}
        placeholder="What happens?"
        onChange={(v) =>
          set((e) => {
            e.title = v;
          }, `title:${id}`)
        }
        className="text-base"
      />
      <Field label="Note">
        <AutoText
          key={`n${id}`}
          value={event.note ?? ""}
          placeholder="Details, ideas, open questions…"
          minRows={2}
          onChange={(v) =>
            set((e) => {
              if (v) e.note = v;
              else delete e.note;
            }, `note:${id}`)
          }
        />
      </Field>
      <Field
        label="Characters"
        hint="Everyone who does something important here. The event shows on each of their lanes."
      >
        <ChipPicker
          options={cast}
          value={event.chars}
          onChange={(v) =>
            set((e) => {
              e.chars = v;
            })
          }
        />
      </Field>
      <Field label="Threads">
        <ChipPicker
          options={threads}
          value={event.threads}
          onChange={(v) =>
            set((e) => {
              e.threads = v;
            })
          }
          empty="No threads yet. Add one on the left."
        />
      </Field>
      {doc.categories.map((cat) => (
        <Field key={cat.id} label={cat.name}>
          <ChipPicker
            options={itemsOf(cat, doc.chapters)}
            value={event.cats?.[cat.id] ?? []}
            onChange={(v) => set((e) => setIds(e, catKey(cat.id), v))}
            empty={`Nothing in ${cat.name} yet. Add some on the left.`}
          />
        </Field>
      ))}
      <Field label="When">
        <div className="grid grid-cols-[1fr_auto] gap-2">
          <Select
            variant="field"
            label="Chapter"
            value={chapter.id}
            options={doc.chapters.map((c) => ({ value: c.id, label: c.name, hint: c.when }))}
            onChange={(to) => {
              // keep its column, as far as the other chapter has columns
              const cols = doc.chapters.find((c) => c.id === to)?.columns.length ?? 1;
              edit((d) => moveEvent(d.chapters, id, to, Math.min(event.col, cols - 1)));
            }}
          />
          <div className="flex items-center">
            <IconButton
              icon={ChevronLeft}
              size="sm"
              label="One column earlier"
              disabled={event.col === 0}
              onClick={() =>
                set((e) => {
                  e.col--;
                })
              }
            />
            <IconButton
              icon={ChevronRight}
              size="sm"
              label="One column later"
              onClick={() => edit((d) => moveEvent(d.chapters, id, chapter.id, event.col + 1))}
            />
          </div>
        </div>
        <p className="mt-1 font-talk text-xs text-taupe">
          {colName(event.col)}
          {(event.span ?? 1) > 1 && <> to {colName(event.col + event.span! - 1)}</>}
          {chapter.when && <> · {chapter.when}</>}
        </p>
      </Field>

      <Field
        label="Arrows"
        hint={
          !(event.links?.length || incoming.length)
            ? "Drag the dot on a card onto another event to draw one."
            : undefined
        }
      >
        <ul className="space-y-2">
          {(event.links ?? []).map((l, i) => (
            <li key={l.to} className="space-y-1">
              <div className="flex items-center gap-1">
                <ArrowRight className="h-3.5 w-3.5 shrink-0 text-taupe" />
                <button
                  onClick={() => go(l.to)}
                  className="min-w-0 flex-1 truncate text-left font-talk text-sm text-bone hover:text-paper hover:underline"
                >
                  {titleOf(l.to)}
                </button>
                <IconButton
                  icon={X}
                  size="sm"
                  label="Remove arrow"
                  tone="danger"
                  onClick={() =>
                    set((e) => {
                      e.links!.splice(i, 1);
                      if (!e.links!.length) delete e.links;
                    })
                  }
                />
              </div>
              <TextInput
                value={l.label ?? ""}
                placeholder="Label (why it leads there)"
                className="h-7 text-sm"
                onChange={(v) =>
                  set((e) => {
                    const x = e.links!.find((y) => y.to === l.to)!;
                    if (v) x.label = v;
                    else delete x.label;
                  }, `link:${id}:${l.to}`)
                }
              />
            </li>
          ))}
          {incoming.map(({ from, label }) => (
            <li key={from.id} className="flex items-center gap-1">
              <ArrowLeft className="h-3.5 w-3.5 shrink-0 text-taupe" />
              <button
                onClick={() => go(from.id)}
                className="min-w-0 flex-1 truncate text-left font-talk text-sm text-bone hover:text-paper hover:underline"
              >
                {from.title || "(untitled)"}
                {label && <span className="text-taupe"> · {label}</span>}
              </button>
            </li>
          ))}
        </ul>
      </Field>
    </div>
  );
}

function ChapterPanel({ id }: { id: string }) {
  const { doc, edit, folded, toggleFolded } = usePick(
    useTimeline,
    "doc",
    "edit",
    "folded",
    "toggleFolded",
  );
  const i = doc.chapters.findIndex((c) => c.id === id);
  const ch = doc.chapters[i];
  if (!ch) return null;
  const set = (fn: (c: typeof ch) => void, key?: string) =>
    edit((d) => {
      const x = d.chapters.find((c) => c.id === id);
      if (x) fn(x);
    }, key);
  // moving only renumbers this chapter: it goes between its new neighbours
  const move = (dir: -1 | 1) => {
    const o = doc.chapters.map((c) => c.order);
    const j = i + dir;
    set((c) => {
      c.order = dir < 0 ? orderBetween(o[j - 1], o[j]) : orderBetween(o[j], o[j + 1]);
    });
    setTimeout(() => nav.toChapter(id), 50);
  };
  return (
    <div className="space-y-5">
      <Section
        title="Chapter"
        actions={
          <>
            <IconButton
              icon={ChevronLeft}
              label="Move earlier"
              disabled={i === 0}
              onClick={() => move(-1)}
            />
            <IconButton
              icon={ChevronRight}
              label="Move later"
              disabled={i === doc.chapters.length - 1}
              onClick={() => move(1)}
            />
            <DeleteButton sel={{ kind: "chapter", id }} />
            <Close />
          </>
        }
      />
      <Field label="Name">
        <TextInput
          value={ch.name}
          onChange={(v) =>
            set((c) => {
              c.name = v;
            }, `name:${id}`)
          }
        />
      </Field>
      <Field label="When" hint="Free text, only a label: 2012 – 2020, 07. – 11.04.2025, Okt 2025">
        <TextInput
          value={ch.when ?? ""}
          placeholder="—"
          onChange={(v) =>
            set((c) => {
              if (v) c.when = v;
              else delete c.when;
            }, `when:${id}`)
          }
        />
      </Field>
      <Field label="Notes">
        <AutoText
          key={id}
          value={ch.notes ?? ""}
          minRows={3}
          onChange={(v) =>
            set((c) => {
              if (v) c.notes = v;
              else delete c.notes;
            }, `notes:${id}`)
          }
        />
      </Field>
      <p className="font-talk text-sm text-taupe">
        {ch.events.length} events in {ch.columns.length} columns.{" "}
        <button
          className="text-bone underline-offset-4 hover:text-paper hover:underline"
          onClick={() => toggleFolded(id)}
        >
          {folded.has(id) ? "Unfold" : "Fold"} it
        </button>{" "}
        (only for you).
      </p>
    </div>
  );
}

function ThreadPanel({ id }: { id: string }) {
  const { doc, edit, setFilter, read } = usePick(useTimeline, "doc", "edit", "setFilter", "read");
  const t = doc.threads.find((x) => x.id === id);
  const count = allEvents(doc.chapters).filter((x) => x.event.threads.includes(id)).length;
  if (!t)
    return (
      <div className="space-y-4">
        <Section title={id} actions={<Close />} />
        <p className="font-talk text-sm text-bone">
          {count} events use this thread, but it isn't in the thread list.
        </p>
        <Button
          size="sm"
          onClick={() =>
            edit((d) => {
              d.threads.push({ id, name: id, color: DEFAULT_COLOR });
            })
          }
        >
          Add it to the list
        </Button>
      </div>
    );
  const set = (fn: (x: NonNullable<typeof t>) => void, key?: string) =>
    edit((d) => {
      const x = d.threads.find((y) => y.id === id);
      if (x) fn(x);
    }, key);
  return (
    <div className="space-y-5">
      <Section
        title="Thread"
        color={visible(t.color)}
        actions={
          <>
            <DeleteButton sel={{ kind: "thread", id }} />
            <Close />
          </>
        }
      />
      <PageNameField
        value={t.name}
        onChange={(v) =>
          set((x) => {
            x.name = v;
          }, `tname:${id}`)
        }
      />
      <AliasField
        value={t.aliases}
        example="Satoru - Kaishi"
        onChange={(v) =>
          set((x) => {
            if (v) x.aliases = v;
            else delete x.aliases;
          }, `taliases:${id}`)
        }
      />
      <Field label="Color">
        <ColorInput
          value={t.color}
          onChange={(v) =>
            set((x) => {
              x.color = v;
            }, `tcolor:${id}`)
          }
        />
      </Field>
      <div className="flex items-center gap-3 font-talk text-sm text-taupe">
        <span>{count} events</span>
        <Button size="sm" onClick={() => setFilter({ threads: [id], chars: [], cats: {} }, null)}>
          <Eye className="h-4 w-4" />
          Focus on it
        </Button>
        <Button size="sm" onClick={() => read({ kind: "thread", id }, "note")}>
          <NotebookText className="h-4 w-4" />
          Note
        </Button>
      </div>
    </div>
  );
}

function CharPanel({ id }: { id: string }) {
  const { doc, edit, setFilter } = usePick(useTimeline, "doc", "edit", "setFilter");
  const c = castOf(doc.roster, []).find((x) => x.id === id);
  const count = allEvents(doc.chapters).filter((x) => x.event.chars.includes(id)).length;
  if (!c)
    return (
      <div className="space-y-4">
        <Section title={id} actions={<Close />} />
        <p className="font-talk text-sm text-bone">
          {count} events use this character, but it isn't in the character list.
        </p>
        <Button
          size="sm"
          onClick={() =>
            edit((d) => {
              d.roster.push({ id, name: id, color: DEFAULT_COLOR });
            })
          }
        >
          Add it to the list
        </Button>
      </div>
    );
  // a game character the list doesn't have yet gets its entry on the first edit
  const set = (fn: (x: NonNullable<typeof c>) => void, key?: string) =>
    edit((d) => {
      let x = d.roster.find((y) => y.id === id);
      if (!x) d.roster.push((x = { id, name: c.name, color: c.color }));
      fn(x);
    }, key);
  return (
    <div className="space-y-5">
      <Section
        title="Character"
        color={visible(c.color)}
        actions={
          <>
            <DeleteButton sel={{ kind: "char", id }} />
            <Close />
          </>
        }
      />
      <PageNameField
        value={c.name}
        onChange={(v) =>
          set((x) => {
            x.name = v;
          }, `cname:${id}`)
        }
      />
      <AliasField
        value={c.aliases}
        example="Rin Takeda"
        onChange={(v) =>
          set((x) => {
            if (v) x.aliases = v;
            else delete x.aliases;
          }, `caliases:${id}`)
        }
      />
      {c.game ? (
        <Field label="Color">
          <p className="font-talk text-sm text-taupe">
            The game's textbox colour (core/gui/say.rpy).
          </p>
        </Field>
      ) : (
        <Field label="Color">
          <ColorInput
            value={c.color}
            onChange={(v) =>
              set((x) => {
                x.color = v;
              }, `ccolor:${id}`)
            }
          />
        </Field>
      )}
      <div className="flex items-center gap-3 font-talk text-sm text-taupe">
        <span>{count} events</span>
        <Button size="sm" onClick={() => setFilter({ chars: [id], threads: [], cats: {} }, null)}>
          <Eye className="h-4 w-4" />
          Focus on {c.name}
        </Button>
      </div>
    </div>
  );
}

function ViewPanel({ id }: { id: string }) {
  const { doc, edit, filter, viewId, setFilter } = usePick(
    useTimeline,
    "doc",
    "edit",
    "filter",
    "viewId",
    "setFilter",
  );
  const v = doc.views.find((x) => x.id === id);
  if (!v) return null;
  const cast = castOf(doc.roster, doc.chapters),
    threads = threadsOf(doc.threads, doc.chapters);
  const names = (ids: string[], list: { id: string; name: string }[]) =>
    ids.map((x) => list.find((y) => y.id === x)?.name ?? x).join(", ");
  const same =
    JSON.stringify({ ...filter }) ===
    JSON.stringify({
      groupBy: v.groupBy,
      chars: v.chars,
      threads: v.threads,
      cats: v.cats,
      hideOthers: v.hideOthers,
    });
  const catOf = (k: string) => doc.categories.find((c) => `cat:${c.id}` === k);
  return (
    <div className="space-y-5">
      <Section
        title="Saved view"
        actions={
          <>
            <DeleteButton sel={{ kind: "view", id }} />
            <Close />
          </>
        }
      />
      <Field label="Name">
        <TextInput
          value={v.name}
          onChange={(x) =>
            edit((d) => {
              const y = d.views.find((z) => z.id === id);
              if (y) y.name = x;
            }, `vname:${id}`)
          }
        />
      </Field>
      <dl className="space-y-1 font-talk text-sm">
        <div>
          <dt className="inline text-taupe">Lanes: </dt>
          <dd className="inline text-bone">
            {v.groupBy === "chars"
              ? "characters"
              : v.groupBy === "threads"
                ? "threads"
                : v.groupBy === "none"
                  ? "one lane"
                  : (catOf(v.groupBy)?.name ?? "characters")}
          </dd>
        </div>
        <div>
          <dt className="inline text-taupe">Characters: </dt>
          <dd className="inline text-bone">{v.chars.length ? names(v.chars, cast) : "all"}</dd>
        </div>
        <div>
          <dt className="inline text-taupe">Threads: </dt>
          <dd className="inline text-bone">
            {v.threads.length ? names(v.threads, threads) : "all"}
          </dd>
        </div>
        {doc.categories
          .filter((c) => v.cats[c.id]?.length)
          .map((c) => (
            <div key={c.id}>
              <dt className="inline text-taupe">{c.name}: </dt>
              <dd className="inline text-bone">{names(v.cats[c.id], itemsOf(c, doc.chapters))}</dd>
            </div>
          ))}
        <div>
          <dt className="inline text-taupe">The rest: </dt>
          <dd className="inline text-bone">{v.hideOthers ? "hidden" : "dimmed"}</dd>
        </div>
      </dl>
      <div className="flex flex-wrap gap-x-3">
        {viewId !== id && (
          <Button size="sm" onClick={() => setFilter(v, id)}>
            <Eye className="h-4 w-4" />
            Show it
          </Button>
        )}
        <Button
          size="sm"
          disabled={same}
          className={cn(same && "hidden")}
          onClick={() =>
            edit((d) => {
              const y = d.views.find((z) => z.id === id);
              if (y) Object.assign(y, filter);
            })
          }
        >
          Replace with what's shown now
        </Button>
      </div>
    </div>
  );
}

/** One item of a category: like a thread (name, colour, focus, note), deleted from the category with a confirm. */
function ItemPanel({ id, cat }: { id: string; cat: string }) {
  const { doc, edit, setFilter, read } = usePick(useTimeline, "doc", "edit", "setFilter", "read");
  const category = doc.categories.find((c) => c.id === cat);
  const t = category?.items.find((x) => x.id === id);
  const count = allEvents(doc.chapters).filter((x) => x.event.cats?.[cat]?.includes(id)).length;
  if (!category || !t)
    return (
      <div className="space-y-4">
        <Section title={id} actions={<Close />} />
        <p className="font-talk text-sm text-bone">
          {count} events use this, but it isn't in {category?.name ?? "its category"}.
        </p>
        {category && (
          <Button
            size="sm"
            onClick={() =>
              edit((d) => {
                d.categories
                  .find((c) => c.id === cat)
                  ?.items.push({ id, name: id, color: DEFAULT_COLOR });
              })
            }
          >
            Add it to {category.name}
          </Button>
        )}
      </div>
    );
  const set = (fn: (x: NonNullable<typeof t>) => void, key?: string) =>
    edit((d) => {
      const x = d.categories.find((c) => c.id === cat)?.items.find((y) => y.id === id);
      if (x) fn(x);
    }, key);
  return (
    <div className="space-y-5">
      <Section
        title={category.name}
        color={visible(t.color)}
        actions={
          <>
            <DeleteButton sel={{ kind: "item", cat, id }} />
            <Close />
          </>
        }
      />
      <PageNameField
        value={t.name}
        onChange={(v) =>
          set((x) => {
            x.name = v;
          }, `iname:${cat}/${id}`)
        }
      />
      <AliasField
        value={t.aliases}
        example="Hirakata (Hometown)"
        onChange={(v) =>
          set((x) => {
            if (v) x.aliases = v;
            else delete x.aliases;
          }, `ialiases:${cat}/${id}`)
        }
      />
      <Field label="Color">
        <ColorInput
          value={t.color}
          onChange={(v) =>
            set((x) => {
              x.color = v;
            }, `icolor:${cat}/${id}`)
          }
        />
      </Field>
      <div className="flex items-center gap-3 font-talk text-sm text-taupe">
        <span>{count} events</span>
        <Button
          size="sm"
          onClick={() =>
            setFilter({ chars: [], threads: [], ...pickPatch(NO_FILTER, catKey(cat), [id]) }, null)
          }
        >
          <Eye className="h-4 w-4" />
          Focus on it
        </Button>
        <Button size="sm" onClick={() => read({ kind: "item", cat, id }, "note")}>
          <NotebookText className="h-4 w-4" />
          Note
        </Button>
      </div>
    </div>
  );
}

/** A category: its name, and deleting it with everything in it. */
function CategoryPanel({ id }: { id: string }) {
  const { doc, edit } = usePick(useTimeline, "doc", "edit");
  const c = doc.categories.find((x) => x.id === id);
  if (!c) return null;
  return (
    <div className="space-y-5">
      <Section
        title="Category"
        actions={
          <>
            <DeleteButton sel={{ kind: "category", id }} />
            <Close />
          </>
        }
      />
      <Field label="Name">
        <TextInput
          value={c.name}
          onChange={(v) =>
            edit((d) => {
              const x = d.categories.find((y) => y.id === id);
              if (x) x.name = v;
            }, `catname:${id}`)
          }
        />
      </Field>
      <p className="font-talk text-sm text-taupe">
        Its entries work like threads: tag them on events, focus on them, group the lanes by them,
        read them as a page. Add them on the left.
      </p>
    </div>
  );
}

/** The name of a page (a character, a thread, an entry). When you're done typing it (the field loses focus),
 *  [[links]] to the old name are renamed along with it (state.ts relinkPage). */
function PageNameField({ value, onChange }: { value: string; onChange: (v: string) => void }) {
  const relinkPage = useTimeline((s) => s.relinkPage);
  /** The name when the field got focus. */
  const was = useRef<string | null>(null);
  return (
    <Field label="Name">
      <div
        onFocus={() => (was.current ??= value)}
        onBlur={(e) => {
          const old = was.current;
          was.current = null;
          if (old !== null) void relinkPage(old, (e.target as HTMLInputElement).value);
        }}
      >
        <TextInput value={value} onChange={onChange} />
      </div>
    </Field>
  );
}
