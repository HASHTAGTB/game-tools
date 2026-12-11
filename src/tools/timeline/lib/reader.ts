import type { Doc } from "./model";
import type { Chapter, StoryEvent } from "./types";

/** The reader: one thread or one character read top to bottom as a page (components/Reader.tsx). Nothing is stored
 *  for it: the page is built from the chapters each time it draws, and its edits go straight into the events. */
export type Reading = { kind: "thread" | "char"; id: string };

type ReadChapter = { chapter: Chapter; events: StoryEvent[] };

/** The list of an event the page is about: its threads, or its characters. */
const listOf = (e: StoryEvent, r: Reading) => (r.kind === "thread" ? e.threads : e.chars);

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

/** Takes an event off the page: out of the thread (or the character out of the event). The event stays on the board. */
export function leave(d: Doc, eventId: string, r: Reading) {
  for (const c of d.chapters)
    for (const e of c.events)
      if (e.id === eventId) {
        if (r.kind === "thread") e.threads = e.threads.filter((t) => t !== r.id);
        else e.chars = e.chars.filter((x) => x !== r.id);
      }
}
