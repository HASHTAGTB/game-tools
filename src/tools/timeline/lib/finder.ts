import { crossLinks } from "@/shared/lib/crossLinks";
import { selectWord } from "@/shared/vault/jump";
import { useFormat } from "@/tools/notes/lib/format";
import {
  allWordsIn,
  fold,
  fuzzyBest,
  lineMatches,
  litWords,
  nfc,
  topHits,
} from "@/shared/lib/fuzzy";
import type { FinderItem, SearchSource } from "@/shared/lib/finder";
import { useTimeline } from "../state";
import { visible } from "./colors";
import { allEvents, castOf, docDims, findEvent } from "./model";
import type { Chapter, StoryEvent } from "./types";
import { nav, reveal, showEvent } from "./nav";
import { dimOfReading, noteKey, readingOf, readingOfNoteKey, type Reading } from "./reader";

/** The Timeline's sources for the finder: pages (characters, threads, a category's entries, by name or alias),
 *  events (by title or who's in them), and the notes of each by what's in them. A pick from another tool
 *  opens the Timeline first. */

const TOOL = "/timeline";
// loaded again after the data folder changed: the finder would search the old one
const ready = () => useTimeline.getState().ensure();

/** Opens a page (on its events, or with `tab` "note" its note), going to the Timeline from elsewhere. */
function openPage(r: Reading, tab?: "note") {
  useTimeline.getState().read(r, tab);
  crossLinks.goTo("/timeline");
}

/** Opens a page on its note with the word of `q` found at `at` selected, once the note's editor is there. */
function openNoteAt(r: Reading, key: string, at: number, q: string) {
  openPage(r, "note");
  const until = Date.now() + 4000;
  const tick = () => {
    const v = useFormat.getState().view;
    if (v && v.state.doc.toString() === useTimeline.getState().doc.notes[key]) selectWord(v, at, q);
    else if (Date.now() < until) setTimeout(tick, 60);
  };
  setTimeout(tick, 0);
}

/** Selects an event and scrolls to it; from another tool, once the board has drawn its card (the reader, a folded
 *  chapter or a focus that hid it are dealt with first, so the card does come). */
function openEvent(id: string) {
  // hash routes: #/timeline
  if (location.hash.startsWith("#/timeline")) return reveal(id);
  if (!showEvent(id)) return;
  crossLinks.goTo("/timeline");
  const until = Date.now() + 4000;
  const wait = () => {
    if (document.querySelector(`[data-event="${CSS.escape(id)}"]`)) nav.toEvent(id);
    else if (Date.now() < until) setTimeout(wait, 80);
  };
  setTimeout(wait, 80);
}

type Names = Map<string, ReturnType<typeof castOf>[number]>;
const namesOf = (): Names => {
  const { doc } = useTimeline.getState();
  return new Map(castOf(doc.roster, doc.chapters).map((c) => [c.id, c]));
};

function eventItem(
  chapter: Chapter,
  event: StoryEvent,
  names: Names,
  q: string,
): (FinderItem & { score: number }) | null {
  const base = eventBase(chapter, event, names);
  if (!q.trim()) return { ...base, score: 0 };
  const title = fold(event.title),
    who = fold(event.chars.map((c) => names.get(c)?.name ?? c).join(" "));
  if (!allWordsIn(q, title, who)) return null;
  // all in the title first, then those that need who's in it
  return {
    ...base,
    marks: litWords(event.title, q, title),
    score: allWordsIn(q, title) ? 1 : 0,
  };
}

function eventBase(chapter: Chapter, event: StoryEvent, names: Names) {
  const color = names.get(event.chars[0])?.color;
  return {
    key: event.id,
    title: nfc(event.title),
    detail: [chapter.name, chapter.columns[event.col]].filter(Boolean).join(" · "),
    color: color && visible(color),
    pick: () => openEvent(event.id),
  };
}

/** Every event in story order: chapter, column, then as listed. */
function storyEvents() {
  const { doc } = useTimeline.getState();
  return allEvents(doc.chapters)
    .map((x, i) => ({ ...x, i }))
    .sort(
      (a, b) =>
        doc.chapters.indexOf(a.chapter) - doc.chapters.indexOf(b.chapter) ||
        a.event.col - b.event.col ||
        a.i - b.i,
    );
}

const events: SearchSource = {
  id: "tl-events",
  tool: TOOL,
  label: "Timeline events",
  load: ready,
  search: (q) => {
    // the cast once per search, not once per event; topHits keeps story order within a score
    const names = namesOf();
    return topHits(
      storyEvents().flatMap(({ chapter, event }) => eventItem(chapter, event, names, q) ?? []),
      60,
    );
  },
  get: (id) => {
    const f = findEvent(useTimeline.getState().doc.chapters, id);
    return f && eventItem(f.chapter, f.event, namesOf(), "");
  },
};

/** Every page: its name, aliases, which list it's in and its colour. */
function pages() {
  return docDims(useTimeline.getState().doc).flatMap((d) =>
    d.items.map((it) => ({ r: readingOf(d.key, it.id), dim: d.title, ...it })),
  );
}

function pageItem(p: ReturnType<typeof pages>[number], marks?: number[]): FinderItem {
  return {
    key: noteKey(p.r),
    title: nfc(p.name),
    marks,
    detail: p.dim,
    color: visible(p.color),
    pick: () => openPage(p.r),
  };
}

const pageSource: SearchSource = {
  id: "tl-pages",
  tool: TOOL,
  label: "Timeline pages",
  load: ready,
  search: (q) =>
    topHits(
      pages().flatMap((p) => {
        const m = fuzzyBest([p.name, ...(p.aliases ?? [])], q);
        if (!m) return [];
        // an alias that matched: shown after the name
        const it = pageItem(p, m.which ? [] : m.marks);
        return [
          {
            ...it,
            detail: m.which ? `${p.dim} · ${p.aliases![m.which - 1]}` : p.dim,
            score: m.score,
          },
        ];
      }),
      40,
    ),
  get: (key) => {
    const p = pages().find((x) => noteKey(x.r) === key);
    return p ? pageItem(p) : null;
  },
};

/** What's in the pages' notes: each line with the words. */
const pageNotes: SearchSource = {
  id: "tl-page-notes",
  tool: TOOL,
  label: "Page notes",
  load: ready,
  search: (q) => {
    const all = pages();
    const out: FinderItem[] = [];
    for (const [key, text] of Object.entries(useTimeline.getState().doc.notes)) {
      const lines = lineMatches(text, q);
      if (!lines.length) continue;
      const r = readingOfNoteKey(key);
      const p = all.find((x) => noteKey(x.r) === key);
      for (const l of lines)
        out.push({
          key: `${key}\n${l.line}`,
          title: p?.name ?? r.id,
          detail: p?.dim ?? dimOfReading(r),
          color: p && visible(p.color),
          snippet: l,
          pick: () => openNoteAt(r, key, l.at, q),
        });
    }
    return out;
  },
};

/** What's in the events' notes: each line with the words (a pick selects the event). */
const eventNotes: SearchSource = {
  id: "tl-event-notes",
  tool: TOOL,
  label: "Event notes",
  load: ready,
  search: (q) => {
    const names = namesOf();
    const out: FinderItem[] = [];
    for (const { chapter, event } of storyEvents()) {
      if (!event.note) continue;
      const base = eventBase(chapter, event, names);
      for (const l of lineMatches(event.note, q))
        out.push({ ...base, key: `event:${event.id}\n${l.line}`, snippet: l });
    }
    return out;
  },
};

/** The Timeline's sources (app/search.ts says how the finder and the settings show them). */
export const timelineSources: SearchSource[] = [pageSource, events, pageNotes, eventNotes];
