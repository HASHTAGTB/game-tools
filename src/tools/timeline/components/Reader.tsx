import { ArrowLeft, LocateFixed, Unlink } from "lucide-react";
import {
  useEffect,
  useLayoutEffect,
  useRef,
  useState,
  type CSSProperties,
  type RefObject,
} from "react";
import { useGame } from "@/shared/lib/game";
import { usePick } from "@/shared/lib/usePick";
import { BoxActs } from "@/shared/ui/box-acts";
import { CARD_MIN, CARD_OUT, TitleCard } from "@/shared/ui/title-card";
import { useScrollOff } from "@/shared/ui/scrollOff";
import { Button } from "@game-tools/ui/button";
import { cn } from "@game-tools/ui/cn";
import { useOwnText } from "@game-tools/ui/field";
import { cascade } from "@game-tools/ui/flair";
import { IconButton } from "@game-tools/ui/icon-button";
import { MotionItem, MotionList } from "@game-tools/ui/motion-list";
import { Tooltip } from "@game-tools/ui/tooltip";
import { visible } from "../lib/colors";
import { crossLinks } from "@/shared/lib/crossLinks";
import { pageNamed } from "../lib/links";
import { castOf, docDims, threadsOf } from "../lib/model";
import { reveal } from "../lib/nav";
import { dimOfReading, leave, noteKey, readerOf, setNote, type Reading } from "../lib/reader";
import type { StoryEvent } from "../lib/types";
import { useTimeline } from "../state";
import { NoteEditor } from "./NoteEditor";
import "@/shared/ui/boxes.css";
import "./reader.css";

/** One thread (or one character) read top to bottom, like a scene in the scene editor: a title card, then every event
 *  in story order as a box, its title and note edited in place, chapters as quiet dividers. Nothing is added, moved
 *  or deleted here (that's the board's): an event can only be taken out of the thread. See ../READER.md. */
export function Reader({ reading }: { reading: Reading }) {
  const read = useTimeline((s) => s.read);
  const tab = useTimeline((s) => s.readTab);
  const { subject, kind, chapters, summary } = usePageData(reading);
  const { page, card } = useOpening(tab === "note");
  useTabSwitch(page, tab);
  // deleted (in the Inspector, or by another author) while being read: back to the board
  const gone = !subject;
  useEffect(() => {
    if (gone) read(null);
  }, [gone, read]);

  if (!subject) return null;
  const color = visible(subject.color);
  return (
    <div className="relative h-full">
      <div ref={page} className="bx-page h-full overflow-y-auto">
        <div className="bx-col">
          <header className="rd-head" style={{ "--who": color } as CSSProperties}>
            <div className="rd-kicker">{kind}</div>
            <h1>{subject.name}</h1>
            <p className="rd-sum">{summary}</p>
          </header>
          {tab === "note" ? (
            <NoteTab reading={reading} name={subject.name} />
          ) : chapters.length ? (
            <ReaderList chapters={chapters} reading={reading} color={color} name={subject.name} />
          ) : (
            <NoEvents reading={reading} name={subject.name} />
          )}
        </div>
      </div>
      {card && <TitleCard top={kind} title={subject.name} line={summary} out={card.out} />}
    </div>
  );
}

/** The Events tab of a page nothing is tagged with yet. */
function NoEvents({ reading, name }: { reading: Reading; name: string }) {
  const read = useTimeline((s) => s.read);
  const what = reading.kind === "thread" ? "thread" : reading.kind === "char" ? "character" : "one";
  return (
    <div className="rd-empty">
      <p>
        Nothing in {name} yet. Events are made on the board: give them this {what} there.
      </p>
      <Button size="sm" onClick={() => read(null)}>
        <ArrowLeft className="h-4 w-4" />
        Back to the board
      </Button>
    </div>
  );
}

/** What the page is about (null once it's gone), its events by chapter, and the line under its name. */
function usePageData(reading: Reading) {
  const doc = useTimeline((s) => s.doc);
  useGame((g) => g.manifest); // the game's characters are in castOf
  const cast = castOf(doc.roster, doc.chapters);
  const dim = docDims(doc).find((d) => d.key === dimOfReading(reading));
  const subject = dim?.items.find((x) => x.id === reading.id);
  // the small line over the name: "Thread", "Character", or the category's name
  const kind =
    reading.kind === "thread"
      ? "Thread"
      : reading.kind === "char"
        ? "Character"
        : (dim?.title ?? "");
  const chapters = readerOf(
    doc.chapters,
    reading,
    cast.map((c) => c.id),
  );
  const count = chapters.reduce((n, c) => n + c.events.length, 0);
  const plural = (n: number, word: string) => `${n} ${word}${n === 1 ? "" : "s"}`;
  const summary = count
    ? `${plural(count, "event")} in ${plural(chapters.length, "chapter")}`
    : "No events yet";
  return { subject, kind, chapters, summary };
}

/** The page's note: Markdown, edited in place. Every keystroke goes into the doc (one undo step per burst of typing,
 *  saved like the rest); an empty note has no file. */
function NoteTab({ reading, name }: { reading: Reading; name: string }) {
  const key = noteKey(reading);
  const text = useTimeline((s) => s.doc.notes[key] ?? "");
  const edit = useTimeline((s) => s.edit);
  return (
    <div className="rd-note-tab">
      <NoteEditor
        value={text}
        hint={
          reading.kind === "thread"
            ? `What ${name} is about, where it should go…`
            : reading.kind === "char"
              ? `Who ${name} is: traits, background, quirks…`
              : `What ${name} is: what's there, who belongs to it…`
        }
        onChange={(v) => edit((d) => setNote(d, key, v), `page-note:${key}`)}
        onOpenLink={(target) => void openLink(target)}
      />
    </div>
  );
}

/** Follows a [[link]] in a note: to a page of the timeline (its Note tab) by name or alias (lib/links.ts), else to
 *  a note in the vault (Notes), else to a character by first name. */
async function openLink(target: string) {
  const st = useTimeline.getState();
  const dims = docDims(st.doc);
  const exact = pageNamed(dims, target, false);
  if (exact) return st.read(exact, "note");
  if (await crossLinks.vaultNote(target)) return;
  const loose = pageNamed(dims, target);
  if (loose) return st.read(loose, "note");
  st.setNotice(`Nothing is called “${target}”.`);
}

/** Switching tabs: what's shown now falls into place from the top, as the page does when it opens. */
function useTabSwitch(page: RefObject<HTMLDivElement | null>, tab: string) {
  const was = useRef(tab);
  useLayoutEffect(() => {
    const el = page.current;
    if (!el || was.current === tab) return;
    was.current = tab;
    cascade(el.querySelectorAll<HTMLElement>(".rd-list > *, .rd-note-tab .cm-line, .rd-empty"));
  }, [page, tab]);
}

/** The events, chapter by chapter, each chapter under a quiet divider. Taking one out crumples it and the rest slide
 *  up, like boxes in a scene. */
function ReaderList({
  chapters,
  reading,
  color,
  name,
}: {
  chapters: ReturnType<typeof readerOf>;
  reading: Reading;
  color: string;
  name: string;
}) {
  // what the list is made of, in order: it slides only when this changes (not while you type)
  const structure = chapters
    .map((c) => `${c.chapter.id}:${c.events.map((e) => e.id).join()}`)
    .join("|");
  return (
    <div className="rd-list relative">
      <MotionList slideWhen={structure}>
        {chapters.flatMap(({ chapter, events }) => [
          <MotionItem as="div" key={`ch:${chapter.id}`} className="rd-ch">
            <span className="rd-ch-name">{chapter.name}</span>
            {chapter.when && <span className="rd-ch-when">{chapter.when}</span>}
          </MotionItem>,
          ...events.map((e) => (
            <MotionItem as="div" key={e.id} className="rd-item">
              <EventBox event={e} reading={reading} color={color} name={name} />
            </MotionItem>
          )),
        ])}
      </MotionList>
    </div>
  );
}

/** The page opens like a scene: its title card is up for a moment with the page hidden behind it, then it goes and
 *  the page falls into place from the top. The Reader is keyed by what it reads, so this plays for each one. A page
 *  opened on its note has nothing to wait for: no card, it just falls into place. */
function useOpening(onNote: boolean) {
  const page = useRef<HTMLDivElement>(null);
  useScrollOff(page);
  // only the tab it opened on counts: the Reader is keyed, so this is read once per page
  const [plain] = useState(onNote);
  const [card, setCard] = useState<{ out: boolean } | null>(plain ? null : { out: false });
  useLayoutEffect(() => {
    const el = page.current;
    if (!el) return;
    el.scrollTop = 0;
    if (plain) {
      cascade(el.querySelectorAll<HTMLElement>(".bx-col > header, .rd-note-tab .cm-line"));
      return;
    }
    el.dataset.opening = "1";
    let gone = 0;
    const go = window.setTimeout(() => {
      delete el.dataset.opening;
      setCard({ out: true });
      cascade(
        [...el.querySelectorAll<HTMLElement>(".bx-col > :not(.rd-list), .rd-list > *")].slice(
          0,
          24,
        ),
      );
      gone = window.setTimeout(() => setCard(null), CARD_OUT);
    }, CARD_MIN);
    return () => {
      window.clearTimeout(go);
      window.clearTimeout(gone);
      delete el.dataset.opening;
    };
  }, [plain]);
  return { page, card };
}

/** One event: its title and its note, edited in place; its characters side by side in the margin on the left, the
 *  box split into one band of colour per character in the same order (the look a colour wash has halfway through);
 *  on hover, its other threads and the buttons in the margin on the right. */
function EventBox({
  event,
  reading,
  color,
  name,
}: {
  event: StoryEvent;
  reading: Reading;
  color: string;
  name: string;
}) {
  const { doc, edit, setNotice } = usePick(useTimeline, "doc", "edit", "setNotice");
  const id = event.id;
  const set = (fn: (e: StoryEvent) => void, key: string) =>
    edit((d) => {
      for (const c of d.chapters) {
        const e = c.events.find((x) => x.id === id);
        if (e) fn(e);
      }
    }, key);
  const cast = castOf(doc.roster, doc.chapters);
  const threads = threadsOf(doc.threads, doc.chapters);
  // in the board's lane order; on a character's page every thread the event is in
  const rank = (id: string) => {
    const i = cast.findIndex((x) => x.id === id);
    return i < 0 ? cast.length : i;
  };
  const people = event.chars
    .toSorted((a, b) => rank(a) - rank(b))
    .map((c) => cast.find((x) => x.id === c) ?? { id: c, name: c, color: "#888888" });
  const others = event.threads
    .filter((t) => reading.kind !== "thread" || t !== reading.id)
    .map((t) => threads.find((x) => x.id === t) ?? { id: t, name: t, color: "#888888" });
  const shown = people.slice(0, MAX_NAMES);
  // no characters: the thread's colour
  const colors = people.length ? people.map((c) => visible(c.color)) : [color];
  const title = event.title.trim() || "Untitled";

  const takeOut = () => {
    edit((d) => leave(d, id, reading));
    setNotice(
      reading.kind === "char"
        ? `Took ${name} out of “${title}”. Ctrl+Z brings it back.`
        : `Took “${title}” out of ${name}. Ctrl+Z brings it back.`,
    );
  };

  return (
    <div
      className="bx-box bx-say bx-dlg rd-ev"
      style={
        {
          "--whoL": colors[0],
          "--bandBg": bands(colors, 9, "var(--color-ink-2)"),
          "--bandBd": bands(colors, 36, "transparent"),
          "--bandOn": bands(colors, 60, "transparent"),
        } as CSSProperties
      }
    >
      {people.length > 0 && (
        <div className="rd-cast">
          {shown.map((c) => (
            <span
              key={c.id}
              className="rd-name"
              style={{ "--whoL": visible(c.color) } as CSSProperties}
            >
              {c.name}
            </span>
          ))}
          {people.length > shown.length && (
            <span
              className="rd-name rd-more"
              title={people
                .slice(shown.length)
                .map((c) => c.name)
                .join(", ")}
            >
              +{people.length - shown.length}
            </span>
          )}
        </div>
      )}
      <Grow
        className="rd-title"
        value={event.title}
        placeholder="What happens?"
        label="Title"
        oneLine
        onEnter={(el) => {
          const note = el
            .closest(".rd-ev")
            ?.querySelector<HTMLTextAreaElement>(".rd-note textarea");
          if (!note) return;
          note.focus();
          note.setSelectionRange(note.value.length, note.value.length);
        }}
        onChange={(v) =>
          set((e) => {
            e.title = v;
          }, `title:${id}`)
        }
      />
      <Grow
        className="rd-note"
        value={event.note ?? ""}
        placeholder="Details, ideas, open questions…"
        label="Note"
        onChange={(v) =>
          set((e) => {
            if (v) e.note = v;
            else delete e.note;
          }, `note:${id}`)
        }
      />
      <BoxActs>
        {others.length > 0 && (
          <span className="rd-threads">
            {others.map((t) => (
              <Tooltip key={t.id} label={t.name}>
                <span
                  className="rd-thread"
                  style={{ "--c": visible(t.color) } as CSSProperties}
                  aria-label={t.name}
                />
              </Tooltip>
            ))}
          </span>
        )}
        <IconButton
          icon={Unlink}
          size="sm"
          label={reading.kind === "char" ? `Take ${name} out` : `Take out of ${name}`}
          onClick={takeOut}
        />
        <IconButton
          icon={LocateFixed}
          size="sm"
          label="Show on the board"
          onClick={() => reveal(id)}
        />
      </BoxActs>
    </div>
  );
}

const MAX_NAMES = 4;

/** One hard-edged band per colour, left to right, each mixed `pct`% into `base`. */
function bands(colors: string[], pct: number, base: string) {
  const w = 100 / colors.length;
  const stops = colors.map(
    (c, i) => `color-mix(in srgb, ${c} ${pct}%, ${base}) ${i * w}% ${(i + 1) * w}%`,
  );
  return `linear-gradient(90deg, ${stops.join(", ")})`;
}

/** A text field that grows with its text by CSS alone (an invisible copy of the text sets its height, like the scene
 *  editor's notes), and keeps its own text while you type in it. */
function Grow({
  value,
  onChange,
  placeholder,
  label,
  className,
  oneLine,
  onEnter,
}: {
  value: string;
  onChange: (v: string) => void;
  placeholder: string;
  label: string;
  className: string;
  /** Enter calls `onEnter` instead of a line break; pasted line breaks turn into spaces. */
  oneLine?: boolean;
  onEnter?: (el: HTMLTextAreaElement) => void;
}) {
  const { ref, text, setText, reset } = useOwnText<HTMLTextAreaElement>(value);
  return (
    <div className={cn("rd-grow", className)} data-value={text || placeholder}>
      <textarea
        ref={ref}
        rows={1}
        value={text}
        aria-label={label}
        placeholder={placeholder}
        spellCheck
        onChange={(e) => {
          const v = oneLine ? e.target.value.replaceAll(/\s*\n\s*/g, " ") : e.target.value;
          setText(v);
          onChange(v);
        }}
        onKeyDown={(e) => {
          if (oneLine && e.key === "Enter") {
            e.preventDefault();
            onEnter?.(e.currentTarget);
          }
        }}
        onBlur={reset}
      />
    </div>
  );
}
