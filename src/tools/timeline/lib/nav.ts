import { useTimeline } from "../state";
import { laneDefs, lanesOf } from "./layout";
import { groupOf, matches } from "./dims";
import { allEvents, docDims, findEvent } from "./model";
import { NO_FOCUS } from "./types";

/** Scrolling the board from elsewhere (sidebar, inspector, checks). The board fills these in while it's mounted. */
export const nav = {
  toChapter: (_id: string) => {},
  toEvent: (_id: string) => {},
};

/** Selects an event and scrolls to it. Unfolds its chapter, and drops the focus if that hides the event. */
export function reveal(id: string) {
  if (showEvent(id)) setTimeout(() => nav.toEvent(id), 60);
}

/** `reveal` without the scroll: leaves the reader, selects the event, unfolds its chapter and drops a focus that hides
 *  it, so the board will draw its card. False if there's no such event. */
export function showEvent(id: string): boolean {
  const st = useTimeline.getState();
  const f = findEvent(st.doc.chapters, id);
  if (!f) return false;
  if (st.reading) st.read(null);
  st.select({ kind: "event", id });
  if (st.folded.has(f.chapter.id)) st.toggleFolded(f.chapter.id);
  const { filter, doc } = st;
  const dims = docDims(doc);
  const group = groupOf(filter, dims);
  const lanes = laneDefs(
    filter,
    group,
    dims,
    allEvents(doc.chapters).map((x) => x.event),
  );
  const onBoard =
    lanesOf(f.event, group, lanes).length > 0 && (!filter.hideOthers || matches(f.event, filter));
  if (!onBoard) {
    st.setFilter(NO_FOCUS, null);
    st.setNotice("Showing everything: the focus hid that event.");
  }
  return true;
}
