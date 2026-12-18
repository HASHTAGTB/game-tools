import { DEFAULT_COLOR } from "@/shared/lib/colors";
import { normalizeRoster, ROSTER_PATH } from "@/shared/lib/roster";
import { strings } from "@/shared/lib/utils";
import { joinPath, stem } from "@/shared/lib/paths";
import { jsonText, listFiles, readJson, toolDir, walkFiles } from "@/shared/lib/workspace";
import type { Doc } from "./model";
import { RESERVED_CAT_IDS } from "./dims";
import type { Category, Chapter, Filter, GroupBy, StoryEvent, Thread, View } from "./types";

const CHAPTERS_DIR = joinPath(toolDir("timeline"), "chapters");
const THREADS_PATH = joinPath(toolDir("timeline"), "threads.json");
const VIEWS_PATH = joinPath(toolDir("timeline"), "views.json");
const CATEGORIES_PATH = joinPath(toolDir("timeline"), "categories.json");
const NOTES_DIR = joinPath(toolDir("timeline"), "notes");
/** The file of a page's note ("characters/rin" → .game-tools/timeline/notes/characters/rin.md). */
export const notePath = (key: string) => joinPath(NOTES_DIR, `${key}.md`);
/** The note key a file in the notes folder stands for ("characters/rin"), or null if it isn't one. */
const noteKeyOf = (path: string) =>
  path.startsWith(`${NOTES_DIR}/`) && path.endsWith(".md")
    ? path.slice(NOTES_DIR.length + 1, -".md".length)
    : null;
const chapterPath = (id: string) => joinPath(CHAPTERS_DIR, `${id}.json`);
/** The chapter id a file name stands for. */
const chapterIdOf = stem;

function normalizeEvent(e: Partial<StoryEvent>): StoryEvent {
  return {
    id: e.id!,
    title: e.title ?? "",
    ...(e.note ? { note: e.note } : {}),
    chars: strings(e.chars),
    threads: strings(e.threads),
    ...normalizeCats(e.cats),
    col: Math.max(0, Math.floor(e.col ?? 0)),
    ...(e.span && e.span > 1 ? { span: Math.floor(e.span) } : {}),
    ...(e.links?.length
      ? {
          links: e.links
            .filter((l) => l?.to)
            .map((l) => ({ to: l.to, ...(l.label ? { label: l.label } : {}) })),
        }
      : {}),
  };
}

/** `{ cats }` with only the categories that have something picked; nothing if none do. */
function normalizeCats(raw: unknown): { cats?: Record<string, string[]> } {
  if (!raw || typeof raw !== "object") return {};
  const cats = Object.fromEntries(
    Object.entries(raw as Record<string, unknown>)
      .map(([k, v]) => [k, strings(v)] as const)
      .filter(([, v]) => v.length > 0),
  );
  return Object.keys(cats).length ? { cats } : {};
}

function normalizeChapter(raw: Partial<Chapter>, fallbackId: string): Chapter {
  const events = (raw.events ?? []).filter((e) => e?.id).map(normalizeEvent);
  const columns = strings(raw.columns);
  // every event needs a column to stand in
  const need = Math.max(1, ...events.map((e) => e.col + (e.span ?? 1)));
  while (columns.length < need) columns.push("");
  return {
    version: 2,
    id: raw.id || fallbackId,
    name: raw.name || raw.id || fallbackId,
    order: typeof raw.order === "number" ? raw.order : 0,
    ...(raw.when ? { when: raw.when } : {}),
    ...(raw.notes ? { notes: raw.notes } : {}),
    columns,
    events,
  };
}

const normalizeThreads = (list: Partial<Thread>[] | undefined): Thread[] =>
  (list ?? [])
    .filter((t) => t?.id)
    .map((t) => ({
      id: t.id!,
      name: t.name || t.id!,
      color: t.color || DEFAULT_COLOR,
      ...(strings(t.aliases).length ? { aliases: strings(t.aliases) } : {}),
    }));

function normalizeCategories(raw: { categories?: Partial<Category>[] } | null): Category[] {
  return (raw?.categories ?? [])
    .filter((c) => c?.id && !RESERVED_CAT_IDS.includes(c.id))
    .map((c) => ({ id: c.id!, name: c.name || c.id!, items: normalizeThreads(c.items) }));
}

const GROUPS = new Set<GroupBy | undefined>(["chars", "threads", "none"]);
export function normalizeFilter(f: Partial<Filter> | null | undefined): Filter {
  const g = f?.groupBy;
  return {
    groupBy: GROUPS.has(g) || (typeof g === "string" && g.startsWith("cat:")) ? g! : "chars",
    chars: strings(f?.chars),
    threads: strings(f?.threads),
    cats: normalizeCats(f?.cats).cats ?? {},
    hideOthers: !!f?.hideOthers,
  };
}

/** A view as it's written: no `cats` while it picks nothing in any category (views made before categories stay as
 *  they were). */
const viewOut = ({ cats, ...v }: View) => (Object.keys(cats).length ? { ...v, cats } : v);

function normalizeViews(raw: { views?: Partial<View>[] } | null): View[] {
  return (raw?.views ?? [])
    .filter((v) => v?.id)
    .map((v) => ({ id: v.id!, name: v.name || v.id!, ...normalizeFilter(v) }));
}

export const sortChapters = <C extends Pick<Chapter, "order" | "name">>(cs: C[]) =>
  [...cs].sort((a, b) => a.order - b.order || a.name.localeCompare(b.name));

/** A chapter as other tools see it (the Scenes tool groups its scenes by them). */
export type ChapterRef = Pick<Chapter, "id" | "name" | "order">;

/** Every chapter's id, name and order, in the timeline's order. A file that doesn't parse still names a chapter (its
 *  file name). */
export async function readChapterRefs(): Promise<ChapterRef[]> {
  const paths = await listFiles(CHAPTERS_DIR, ".json");
  const raw = await Promise.all(paths.map((p) => readJson<Partial<Chapter>>(p).catch(() => null)));
  return sortChapters(
    raw
      .map((c, i) => normalizeChapter(c ?? {}, chapterIdOf(paths[i])))
      .map(({ id, name, order }) => ({ id, name, order })),
  );
}

// ---------------------------------------------------------------- the doc as files

export const EMPTY_DOC: Doc = {
  chapters: [],
  roster: [],
  threads: [],
  categories: [],
  views: [],
  notes: {},
};

/** Every file the doc is made of, as path → text. */
export function docFiles(d: Doc): Map<string, string> {
  const out = new Map<string, string>();
  for (const c of d.chapters) out.set(chapterPath(c.id), jsonText(c));
  out.set(ROSTER_PATH, jsonText({ version: 1, characters: d.roster }));
  out.set(THREADS_PATH, jsonText({ version: 1, threads: d.threads }));
  out.set(CATEGORIES_PATH, jsonText({ version: 1, categories: d.categories }));
  out.set(VIEWS_PATH, jsonText({ version: 1, views: d.views.map(viewOut) }));
  // a note emptied out is deleted (it isn't in the doc any more)
  for (const [key, text] of Object.entries(d.notes)) out.set(notePath(key), text);
  return out;
}

const SHARED_BLANK = docFiles(EMPTY_DOC);
/** The shared lists are written once they hold something (or their file exists). */
export const blankFile = (path: string) => SHARED_BLANK.get(path);

/** Files of the doc in the data folder (the shared ones may not exist yet). */
export const docPaths = async () => [
  ...(await listFiles(CHAPTERS_DIR, ".json")),
  ...SHARED_BLANK.keys(),
  ...(await walkFiles(NOTES_DIR)).filter((p) => noteKeyOf(p) !== null),
];

/** The shared lists, each put into the doc from its file's JSON (of any shape: each normalizer copes, hence `never`). */
const SHARED_FILES: Record<string, (d: Doc, data: never) => Doc> = {
  [ROSTER_PATH]: (d, data) => ({ ...d, roster: normalizeRoster(data).characters }),
  [THREADS_PATH]: (d, data: { threads?: (Partial<Thread> & { notes?: unknown })[] }) => ({
    ...d,
    threads: normalizeThreads(data.threads),
    notes: { ...oldThreadNotes(data.threads), ...d.notes },
  }),
  [CATEGORIES_PATH]: (d, data) => ({ ...d, categories: normalizeCategories(data) }),
  [VIEWS_PATH]: (d, data) => ({ ...d, views: normalizeViews(data) }),
};

/** Notes kept the old way, inside threads.json (`"notes": "…"` on a thread), as note keys → text. They go into the
 *  doc unless the thread already has a note file, and the next save writes them as notes/threads/<id>.md (and
 *  threads.json without them), so a copy that was never moved over by hand loses nothing. */
function oldThreadNotes(
  list: { id?: string; notes?: unknown }[] | undefined,
): Record<string, string> {
  return Object.fromEntries(
    (list ?? [])
      .filter((t) => t?.id && typeof t.notes === "string" && t.notes.trim())
      .map((t) => [`threads/${t.id}`, t.notes as string]),
  );
}

/** A note's text put in (null or empty: it's gone). */
function applyNote(d: Doc, key: string, text: string | null): Doc {
  const { [key]: _gone, ...notes } = d.notes;
  return { ...d, notes: text?.trim() ? { ...notes, [key]: text } : notes };
}

/** The doc with one file's contents put in (null: the file was deleted; a shared list then stays as it is, and is
 *  written again with the next edit). Throws if it doesn't parse. */
export function applyFile(d: Doc, path: string, text: string | null): Doc {
  const key = noteKeyOf(path);
  if (key !== null) return applyNote(d, key, text);
  const data = text === null ? null : JSON.parse(text);
  const shared = SHARED_FILES[path];
  if (shared) return data ? shared(d, data as never) : d;
  const rest = d.chapters.filter((c) => chapterPath(c.id) !== path);
  if (!data) return { ...d, chapters: rest };
  return { ...d, chapters: sortChapters([...rest, normalizeChapter(data, chapterIdOf(path))]) };
}

/** What a file is called in messages. */
const SHARED_LABELS: Record<string, string> = {
  [ROSTER_PATH]: "The character list",
  [THREADS_PATH]: "The thread list",
  [CATEGORIES_PATH]: "The categories",
  [VIEWS_PATH]: "The saved views",
};
export function fileLabel(d: Doc, path: string) {
  const note = noteKeyOf(path);
  if (note !== null) return `The note on ${noteName(d, note)}`;
  return (
    SHARED_LABELS[path] ??
    `Chapter "${d.chapters.find((c) => chapterPath(c.id) === path)?.name ?? chapterIdOf(path)}"`
  );
}

/** Who or what a note is about, by name ("Rin", "Love"), for messages. */
function noteName(d: Doc, key: string) {
  const [kind, id] = key.split("/");
  const list =
    kind === "threads"
      ? d.threads
      : kind === "characters"
        ? d.roster
        : (d.categories.find((c) => c.id === kind)?.items ?? []);
  return list.find((x) => x.id === id)?.name ?? id ?? key;
}
