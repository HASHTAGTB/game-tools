import type { RosterCharacter } from "@/shared/lib/roster";
import { allEvents, position } from "./model";
import type { Category, Chapter, Thread } from "./types";

type Target = { kind: "event" | "thread" | "char" | "chapter"; id: string };
/** `go`: what clicking a check does when it isn't about one thing. */
export type Check = {
  level: "error" | "warning" | "info";
  message: string;
  target?: Target;
  go?: "thread-lanes";
};

/** A thread missing from this many chapters in a row (and then back) gets a note. */
const THREAD_GAP = 3;

const name = (t: string) => `"${t.length > 50 ? `${t.slice(0, 48)}…` : t || "(untitled)"}"`;

/** A few things worth a look. Kept short on purpose: problems, not style rules. */
export function runChecks(
  chapters: Chapter[],
  roster: RosterCharacter[],
  threads: Thread[],
  categories: Category[],
): Check[] {
  return [
    ...eventChecks(chapters),
    ...referenceChecks(chapters, roster, threads),
    ...categories.flatMap((c) => unknownItems(chapters, c)),
    ...threads.flatMap((t) => quietThread(chapters, t)),
    ...chapters.flatMap(emptyColumns),
    ...noThreadNote(chapters),
  ];
}

/** Each event: broken or backwards arrows, no title, no characters. */
function eventChecks(chapters: Chapter[]): Check[] {
  const out: Check[] = [];
  const ids = new Set(allEvents(chapters).map((x) => x.event.id));
  const pos = position(chapters);
  for (const { chapter, event: e } of allEvents(chapters)) {
    const target = { kind: "event" as const, id: e.id };
    for (const l of e.links ?? []) {
      if (!ids.has(l.to))
        out.push({
          level: "error",
          message: `${name(e.title)} points to an event that no longer exists.`,
          target,
        });
      else if (!l.label && pos.get(l.to)! < pos.get(e.id)!)
        out.push({
          level: "warning",
          message: `${name(e.title)} has an arrow back to an earlier event without a label. Label it if it's a reminder, or turn it around.`,
          target,
        });
    }
    if (!e.title.trim())
      out.push({
        level: "warning",
        message: `An event in "${chapter.name}" has no title.`,
        target,
      });
    if (!e.chars.length)
      out.push({ level: "info", message: `${name(e.title)} has no characters.`, target });
  }
  return out;
}

/** Characters and threads events use that don't exist, and threads no event uses. */
function referenceChecks(
  chapters: Chapter[],
  roster: RosterCharacter[],
  threads: Thread[],
): Check[] {
  const events = allEvents(chapters).map((x) => x.event);
  const chars = new Set(roster.map((c) => c.id));
  const threadIds = new Set(threads.map((t) => t.id));
  const used = new Set(events.flatMap((e) => e.threads));
  const unknownChars = new Set(events.flatMap((e) => e.chars).filter((c) => !chars.has(c)));
  const unknownThreads = [...used].filter((t) => !threadIds.has(t));
  return [
    ...[...unknownChars].map((c) => ({
      level: "warning" as const,
      message: `"${c}" is used by events but isn't in the character list.`,
      target: { kind: "char" as const, id: c },
    })),
    ...unknownThreads.map((t) => ({
      level: "warning" as const,
      message: `The thread "${t}" is used by events but doesn't exist.`,
      target: { kind: "thread" as const, id: t },
    })),
    ...threads
      .filter((t) => !used.has(t.id))
      .map((t) => ({
        level: "info" as const,
        message: `The thread "${t.name}" has no events yet.`,
        target: { kind: "thread" as const, id: t.id },
      })),
  ];
}

/** Entries of a category that events use but that aren't in it (deleted, or from someone else's edit). */
function unknownItems(chapters: Chapter[], cat: Category): Check[] {
  const known = new Set(cat.items.map((i) => i.id));
  const used = new Set(allEvents(chapters).flatMap((x) => x.event.cats?.[cat.id] ?? []));
  return [...used]
    .filter((id) => !known.has(id))
    .map((id) => ({
      level: "warning" as const,
      message: `"${id}" is used by events but isn't in ${cat.name}.`,
    }));
}

/** A thread that goes quiet for a while and comes back. */
function quietThread(chapters: Chapter[], t: Thread): Check[] {
  const out: Check[] = [];
  const at = chapters.flatMap((c, i) =>
    c.events.some((e) => e.threads.includes(t.id)) ? [i] : [],
  );
  for (let k = 1; k < at.length; k++) {
    const gap = at[k] - at[k - 1] - 1;
    if (gap < THREAD_GAP) continue;
    const span =
      gap === 1
        ? `"${chapters[at[k - 1] + 1].name}"`
        : `"${chapters[at[k - 1] + 1].name}" – "${chapters[at[k] - 1].name}"`;
    out.push({
      level: "info",
      message: `"${t.name}" goes quiet for ${gap} chapters (${span}) and comes back in "${chapters[at[k]].name}".`,
      target: { kind: "thread", id: t.id },
    });
  }
  return out;
}

/** Named columns nothing happens in. */
function emptyColumns(c: Chapter): Check[] {
  const covered = new Set<number>();
  for (const e of c.events) for (let i = e.col; i < e.col + (e.span ?? 1); i++) covered.add(i);
  const empty = c.columns.filter((label, i) => label.trim() && !covered.has(i));
  if (!empty.length) return [];
  return [
    {
      level: "info",
      target: { kind: "chapter", id: c.id },
      message:
        empty.length === 1
          ? `The column "${empty[0]}" in "${c.name}" has no events.`
          : `"${c.name}" has named columns with no events: ${empty.join(", ")}.`,
    },
  ];
}

function noThreadNote(chapters: Chapter[]): Check[] {
  const noThread = allEvents(chapters).filter((x) => !x.event.threads.length).length;
  if (!noThread) return [];
  return [
    {
      level: "info",
      go: "thread-lanes",
      message: `${noThread === 1 ? "1 event has" : `${noThread} events have`} no thread. Click to group the lanes by thread; they're in the "No thread" lane at the bottom.`,
    },
  ];
}
