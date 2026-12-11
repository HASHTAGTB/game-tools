import { ArrowLeft, LocateFixed, Unlink } from "lucide-react";
import { useEffect, useLayoutEffect, useRef, useState, type CSSProperties } from "react";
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
import { castOf, threadsOf } from "../lib/model";
import { reveal } from "../lib/nav";
import { leave, readerOf, type Reading } from "../lib/reader";
import type { StoryEvent } from "../lib/types";
import { useTimeline } from "../state";
import "@/shared/ui/boxes.css";
import "./reader.css";

/** One thread (or one character) read top to bottom, like a scene in the scene editor: a title card, then every event
 *  in story order as a box, its title and note edited in place, chapters as quiet dividers. Nothing is added, moved
 *  or deleted here (that's the board's): an event can only be taken out of the thread. See ../READER.md. */
export function Reader({ reading }: { reading: Reading }) {
  const read = useTimeline((s) => s.read);
  const { subject, chapters, notes, summary } = usePageData(reading);
  const { page, card } = useOpening();
  // deleted (in the Inspector, or by another author) while being read: back to the board
  const gone = !subject;
  useEffect(() => {
    if (gone) read(null);
  }, [gone, read]);

  if (!subject) return null;
  const kind = reading.kind === "thread" ? "Thread" : "Character";
  const color = visible(subject.color);
  return (
    <div className="relative h-full">
      <div ref={page} className="bx-page h-full overflow-y-auto">
        <div className="bx-col">
          <header className="rd-head" style={{ "--who": color } as CSSProperties}>
            <div className="rd-kicker">{kind}</div>
            <h1>{subject.name}</h1>
            {notes && <p className="rd-notes">{notes}</p>}
            <p className="rd-sum">{summary}</p>
          </header>
          {chapters.length ? (
            <ReaderList chapters={chapters} reading={reading} color={color} name={subject.name} />
          ) : (
            <div className="rd-empty">
              <p>
                Nothing in {subject.name} yet. Events are made on the board: give them this{" "}
                {reading.kind === "thread" ? "thread" : "character"} there.
              </p>
              <Button size="sm" onClick={() => read(null)}>
                <ArrowLeft className="h-4 w-4" />
                Back to the board
              </Button>
            </div>
          )}
        </div>
      </div>
      {card && <TitleCard top={kind} title={subject.name} line={notes || summary} out={card.out} />}
    </div>
  );
}

/** What the page is about (null once it's gone), its events by chapter, and the line under its name. */
function usePageData(reading: Reading) {
  const doc = useTimeline((s) => s.doc);
  useGame((g) => g.manifest); // the game's characters are in castOf
  const cast = castOf(doc.roster, doc.chapters);
  const thread =
    reading.kind === "thread"
      ? threadsOf(doc.threads, doc.chapters).find((t) => t.id === reading.id)
      : undefined;
  const subject = reading.kind === "thread" ? thread : cast.find((c) => c.id === reading.id);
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
  return { subject, chapters, notes: thread?.notes, summary };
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
 *  the page falls into place from the top. The Reader is keyed by what it reads, so this plays for each one. */
function useOpening() {
  const page = useRef<HTMLDivElement>(null);
  useScrollOff(page);
  const [card, setCard] = useState<{ out: boolean } | null>({ out: false });
  useLayoutEffect(() => {
    const el = page.current;
    if (!el) return;
    el.dataset.opening = "1";
    el.scrollTop = 0;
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
  }, []);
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
    .filter((t) => reading.kind === "char" || t !== reading.id)
    .map((t) => threads.find((x) => x.id === t) ?? { id: t, name: t, color: "#888888" });
  const shown = people.slice(0, MAX_NAMES);
  // no characters: the thread's colour
  const colors = people.length ? people.map((c) => visible(c.color)) : [color];
  const title = event.title.trim() || "Untitled";

  const takeOut = () => {
    edit((d) => leave(d, id, reading));
    setNotice(
      reading.kind === "thread"
        ? `Took “${title}” out of ${name}. Ctrl+Z brings it back.`
        : `Took ${name} out of “${title}”. Ctrl+Z brings it back.`,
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
              <span className="bx-dot" />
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
          label={reading.kind === "thread" ? `Take out of ${name}` : `Take ${name} out`}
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
