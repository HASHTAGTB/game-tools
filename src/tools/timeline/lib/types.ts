/** Timeline data, in the data folder's `.game-tools/timeline/`:
 *
 *    chapters/<id>.json   one chapter (a stretch of story time) with its events. One file each, so authors editing
 *                         different chapters never touch the same file.
 *    threads.json         storylines that run across chapters ("Love", "Kaishis Zerfall")
 *    categories.json      the user's own lists (places, clubs…), each item tagged on events like a thread
 *    views.json           saved views (a filter + grouping), shared by everyone
 *    notes/<kind>/<id>.md a page's note (Markdown, its Note tab): notes/characters/rin.md, notes/threads/love.md,
 *                         notes/<category id>/<item id>.md. Only written while it has text.
 *
 *  Time is order, not maths: chapters are ordered blocks, and each chapter is a row of columns. Events in the same
 *  column happen at the same time; an event can span several columns. Dates are only labels. */

export type Chapter = {
  version: 2;
  id: string;
  name: string;
  /** Sort key along the axis (any number; moving a chapter only renumbers that one). */
  order: number;
  /** When it happens, as free text: "2012 – 2020", "07. – 11.04.2025". */
  when?: string;
  notes?: string;
  /** One label per column ("" for none). Its length is the number of columns. */
  columns: string[];
  events: StoryEvent[];
};

export type StoryEvent = {
  id: string;
  title: string;
  note?: string;
  /** Characters who do something important here; the event shows on each of their lanes. */
  chars: string[];
  /** Thread ids. */
  threads: string[];
  /** Category id → its item ids, like `threads` for each category. Only categories with something picked. */
  cats?: Record<string, string[]>;
  /** Column within its chapter (0-based). */
  col: number;
  /** How many columns it covers. Missing: 1. */
  span?: number;
  /** Arrows to other events (any chapter). They belong to the event they start at. */
  links?: Link[];
};

type Link = { to: string; label?: string };

export type Thread = {
  id: string;
  name: string;
  color: string;
  /** Other names [[links]] in notes may use ("Hirakata (Hometown)"). */
  aliases?: string[];
};

/** One of the user's own lists ("Orte", "Clubs"): its items work like threads (a colour, a note, tagged on events,
 *  lanes, focus, a page). */
export type Category = { id: string; name: string; items: Thread[] };

/** Lanes by character, by thread, by one category's items, or one lane. */
export type GroupBy = "chars" | "threads" | "none" | `cat:${string}`;

/** What the board shows. A saved view is this plus a name; the current one is kept per browser. */
export type Filter = {
  groupBy: GroupBy;
  /** Only these characters (empty: all). */
  chars: string[];
  /** Only these threads (empty: all). */
  threads: string[];
  /** Category id → only these of its items (missing or empty: all). */
  cats: Record<string, string[]>;
  /** Hide what doesn't match instead of dimming it; empty columns and chapters fold away. */
  hideOthers: boolean;
};

export type View = Filter & { id: string; name: string };

/** Nothing focused, nothing hidden (the lanes stay as they are). */
export const NO_FOCUS = { chars: [], threads: [], cats: {}, hideOthers: false } satisfies Omit<
  Filter,
  "groupBy"
>;
export const NO_FILTER: Filter = { groupBy: "chars", ...NO_FOCUS };
