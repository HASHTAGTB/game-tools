import { crossLinks } from "@/shared/lib/crossLinks";
import { allWordsIn, fold, fuzzyBest, litWords, nfc, topHits, wordMatch } from "@/shared/lib/fuzzy";
import type { FinderFilter, FinderItem } from "@/shared/lib/finder";
import { useTimeline } from "../state";
import { visible } from "./colors";
import { allEvents, castOf, docDims, findEvent } from "./model";
import type { Chapter, StoryEvent } from "./types";
import { nav, reveal, showEvent } from "./nav";
import { dimOfReading, noteKey, readingOf, readingOfNoteKey, type Reading } from "./reader";

/** The Timeline's finder filters: events (title, note, who's in it), pages (characters, threads, a category's
 *  entries, by name or alias) and the pages' notes (by what's in them). They also serve Everywhere from the other
 *  tools: a pick there opens the Timeline first. */

// loaded again after the data folder changed: the other tools' Everywhere would search the old one
const ready = () => useTimeline.getState().ensure();

/** Opens a page (on its events, or with `tab` "note" its note), going to the Timeline from elsewhere. */
function openPage(r: Reading, tab?: "note") {
  useTimeline.getState().read(r, tab);
  crossLinks.goTo("/timeline");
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
  const color = names.get(event.chars[0])?.color;
  const base = {
    key: event.id,
    title: nfc(event.title),
    detail: [chapter.name, chapter.columns[event.col]].filter(Boolean).join(" · "),
    color: color && visible(color),
    pick: () => openEvent(event.id),
  };
  if (!q.trim()) return { ...base, score: 0 };
  const title = fold(event.title),
    note = fold(event.note ?? ""),
    who = fold(event.chars.map((c) => names.get(c)?.name ?? c).join(" "));
  if (!allWordsIn(q, title, note, who)) return null;
  const inTitle = allWordsIn(q, title, who);
  return {
    ...base,
    marks: litWords(event.title, q, title),
    // a bit of the note around the words when the title doesn't have them all
    snippet: inTitle ? undefined : (wordMatch(event.note ?? "", q, note) ?? undefined),
    score: inTitle ? 1 : 0,
  };
}

const events: FinderFilter = {
  id: "events",
  label: "Events",
  load: ready,
  search: (q) => {
    const { doc } = useTimeline.getState();
    // story order: chapter, column, then as listed; title hits first (topHits keeps the order within a score)
    const story = allEvents(doc.chapters)
      .map((x, i) => ({ ...x, i }))
      .sort(
        (a, b) =>
          doc.chapters.indexOf(a.chapter) - doc.chapters.indexOf(b.chapter) ||
          a.event.col - b.event.col ||
          a.i - b.i,
      );
    // the cast once per search, not once per event
    const names = namesOf();
    return topHits(
      story.flatMap(({ chapter, event }) => eventItem(chapter, event, names, q) ?? []),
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

const pageFilter: FinderFilter = {
  id: "pages",
  label: "Pages",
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

const notes: FinderFilter = {
  id: "notes",
  label: "Page notes",
  load: ready,
  search: (q) => {
    const all = pages();
    const out: FinderItem[] = [];
    for (const [key, text] of Object.entries(useTimeline.getState().doc.notes)) {
      const snip = wordMatch(text, q);
      if (!snip) continue;
      const r = readingOfNoteKey(key);
      const p = all.find((x) => noteKey(x.r) === key);
      out.push({
        key,
        title: p?.name ?? r.id,
        detail: p?.dim ?? dimOfReading(r),
        color: p && visible(p.color),
        snippet: snip,
        pick: () => openPage(r, "note"),
      });
    }
    return out;
  },
};

/** The Timeline's own filters, in chip order. */
export const timelineFilters: FinderFilter[] = [events, pageFilter, notes];
