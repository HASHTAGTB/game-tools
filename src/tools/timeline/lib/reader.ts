import { catKey, idsOf, setIds, type DimKey } from "./dims";
import type { Doc } from "./model";
import type { Chapter, StoryEvent } from "./types";

/** The reader: one thread or one character read top to bottom as a page (components/Reader.tsx). Nothing is stored
 *  for it: the page is built from the chapters each time it draws, and its edits go straight into the events. */
export type Reading =
  | { kind: "thread"; id: string }
  | { kind: "char"; id: string }
  /** an item of the category `cat` */
  | { kind: "item"; cat: string; id: string };
/** The page's two tabs: its events in story order, or its note (Markdown). */
export type ReadTab = "events" | "note";

/** Where a page's note is kept: `notes/<key>.md` in the timeline folder ("characters/rin", "threads/love"). */
export const noteKey = (r: Reading) =>
  `${r.kind === "thread" ? "threads" : r.kind === "char" ? "characters" : r.cat}/${r.id}`;

/** The page of `id` in a dimension. */
export const readingOf = (k: DimKey, id: string): Reading =>
  k === "chars"
    ? { kind: "char", id }
    : k === "threads"
      ? { kind: "thread", id }
      : { kind: "item", cat: k.slice("cat:".length), id };

/** The page a note key belongs to (`noteKey` backwards). */
export function readingOfNoteKey(key: string): Reading {
  const [folder, ...rest] = key.split("/");
  const id = rest.join("/");
  return folder === "characters"
    ? { kind: "char", id }
    : folder === "threads"
      ? { kind: "thread", id }
      : { kind: "item", cat: folder, id };
}

/** The dimension a page is about (dims.ts). */
export const dimOfReading = (r: Reading): DimKey =>
  r.kind === "thread" ? "threads" : r.kind === "char" ? "chars" : catKey(r.cat);

/** The same page? */
export const samePage = (a: Reading | null, b: Reading) => !!a && noteKey(a) === noteKey(b);

/** Put a note's text in; an empty one is dropped (its file goes). */
export function setNote(d: Doc, key: string, text: string) {
  if (text.trim()) d.notes[key] = text;
  else delete d.notes[key];
}

type ReadChapter = { chapter: Chapter; events: StoryEvent[] };

/** The list of an event the page is about: its threads, its characters, or its items in the category. */
const listOf = (e: StoryEvent, r: Reading) => idsOf(e, dimOfReading(r));

/** The page's events in story order: chapters in their order, then by column. Events in the same column go in the
 *  order of their first character in `cast` (the board's lanes, top to bottom). Chapters with none are left out. */
export function readerOf(chapters: Chapter[], r: Reading, cast: string[]): ReadChapter[] {
  const lane = (e: StoryEvent) => {
    const i = e.chars.length ? cast.indexOf(e.chars[0]) : -1;
    return i < 0 ? cast.length : i;
  };
  return chapters
    .map((chapter) => ({
      chapter,
      events: chapter.events
        .filter((e) => listOf(e, r).includes(r.id))
        .toSorted((a, b) => a.col - b.col || lane(a) - lane(b)),
    }))
    .filter((c) => c.events.length > 0);
}

/** Takes an event off the page: out of the thread (the character or the item out of the event). The event stays on the board. */
export function leave(d: Doc, eventId: string, r: Reading) {
  for (const c of d.chapters)
    for (const e of c.events)
      if (e.id === eventId) {
        setIds(
          e,
          dimOfReading(r),
          listOf(e, r).filter((x) => x !== r.id),
        );
      }
}
