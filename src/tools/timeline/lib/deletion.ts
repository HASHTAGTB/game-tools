import { useTimeline, type Selection } from "../state";
import { catKey, setIds } from "./dims";
import { allEvents, castOf, deleteEvent, type Doc } from "./model";
import { noteKey, setNote } from "./reader";
import type { StoryEvent } from "./types";

/** Deleting one of the timeline's things (not events: those go without asking, actions.ts removeEvent): the button's
 *  name, the question, and the deed. The Inspector's trash button and the sidebar rows (hover and right-click) ask
 *  the same question and do the same thing. */
type Deletion = { label: string; message: string; confirm?: string; run: () => void };

type Sel = NonNullable<Selection>;

/** How to delete what `sel` points at, or null where it can't be (a game character comes back from the game). */
export const deletionOf = (sel: Sel): Deletion | null =>
  KINDS[sel.kind](useTimeline.getState().doc, sel);

/** How many events `has` something. */
const uses = (doc: Doc, has: (e: StoryEvent) => boolean) =>
  allEvents(doc.chapters).filter((x) => has(x.event)).length;

const KINDS: Record<Sel["kind"], (doc: Doc, sel: Sel) => Deletion | null> = {
  event: () => null,
  chapter(doc, { id }) {
    const ch = doc.chapters.find((c) => c.id === id);
    if (!ch) return null;
    return {
      label: "Delete chapter",
      message: ch.events.length
        ? `Delete "${ch.name}" and its ${ch.events.length} events?`
        : `Delete "${ch.name}"?`,
      run: () =>
        drop(
          (s) =>
            is("chapter", id)(s) || (s.kind === "event" && ch.events.some((e) => e.id === s.id)),
          (d) => {
            for (const e of ch.events) deleteEvent(d.chapters, e.id);
            d.chapters = d.chapters.filter((c) => c.id !== id);
          },
        ),
    };
  },
  thread(doc, { id }) {
    const t = doc.threads.find((x) => x.id === id);
    if (!t) return null;
    return {
      label: "Delete thread",
      message: `Delete the thread "${t.name}" and its note? Its ${uses(doc, (e) => e.threads.includes(id))} events stay, they just lose the thread.`,
      run: () =>
        drop(is("thread", id), (d) => {
          for (const { event } of allEvents(d.chapters))
            event.threads = event.threads.filter((x) => x !== id);
          d.threads = d.threads.filter((x) => x.id !== id);
          setNote(d, noteKey({ kind: "thread", id }), "");
        }),
    };
  },
  char(doc, { id }) {
    const c = castOf(doc.roster, []).find((x) => x.id === id);
    // the game's characters stay: they come back from the game anyway
    if (!c || c.game) return null;
    return {
      label: "Remove character",
      confirm: "Remove",
      message: `Remove ${c.name} from the character list (shared by all tools)? Events keep the id.`,
      run: () =>
        drop(is("char", id), (d) => {
          d.roster = d.roster.filter((r) => r.id !== id);
        }),
    };
  },
  view(doc, { id }) {
    const v = doc.views.find((x) => x.id === id);
    if (!v) return null;
    return {
      label: "Delete view",
      message: `Delete the view "${v.name}" for everyone?`,
      run: () =>
        drop(is("view", id), (d) => {
          d.views = d.views.filter((x) => x.id !== id);
        }),
    };
  },
  item(doc, { id, cat = "" }) {
    const category = doc.categories.find((c) => c.id === cat);
    const t = category?.items.find((x) => x.id === id);
    if (!category || !t) return null;
    return {
      label: `Delete from ${category.name}`,
      message: `Delete "${t.name}" from ${category.name}, with its note? Its ${uses(doc, (e) => !!e.cats?.[cat]?.includes(id))} events stay, they just lose it.`,
      run: () =>
        drop(is("item", id, cat), (d) => {
          for (const { event } of allEvents(d.chapters))
            setIds(
              event,
              catKey(cat),
              (event.cats?.[cat] ?? []).filter((x) => x !== id),
            );
          const c = d.categories.find((x) => x.id === cat);
          if (c) c.items = c.items.filter((x) => x.id !== id);
          setNote(d, noteKey({ kind: "item", cat, id }), "");
        }),
    };
  },
  category(doc, { id }) {
    const c = doc.categories.find((x) => x.id === id);
    if (!c) return null;
    return {
      label: "Delete category",
      message: `Delete the category "${c.name}" with its ${c.items.length} entries and their notes? Its ${uses(doc, (e) => !!e.cats?.[id]?.length)} events stay, they just lose them.`,
      // the focus on it goes with it (state.ts dropGoneFocus)
      run: () =>
        drop(
          (s) => is("category", id)(s) || (s.kind === "item" && s.cat === id),
          (d) => dropCategory(d, id),
        ),
    };
  },
};

/** Whether a selection is the thing of this kind and id (in category `cat`, for an item). */
const is = (kind: Sel["kind"], id: string, cat?: string) => (s: Sel) =>
  s.kind === kind && s.id === id && (cat === undefined || s.cat === cat);

/** Deletes; the Inspector closes first if it's showing what goes (`gone`), else it stays on what it shows (the row's
 *  trash can delete something other than what's open). */
function drop(gone: (s: Sel) => boolean, fn: (d: Doc) => void) {
  const { selection, select, edit } = useTimeline.getState();
  if (selection && gone(selection)) select(null);
  edit(fn);
}

/** Deletes a category everywhere: from the list, from every event, its notes, and from the saved views. */
function dropCategory(d: Doc, id: string) {
  d.categories = d.categories.filter((x) => x.id !== id);
  for (const { event } of allEvents(d.chapters)) setIds(event, catKey(id), []);
  for (const key of Object.keys(d.notes)) if (key.startsWith(`${id}/`)) delete d.notes[key];
  for (const v of d.views) {
    delete v.cats[id];
    if (v.groupBy === catKey(id)) v.groupBy = "chars";
  }
}
