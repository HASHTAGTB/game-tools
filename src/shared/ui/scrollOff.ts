import { EditorView } from "@codemirror/view";
import { useEffect, type RefObject } from "react";

/** How close (px) the caret may get to a scroller's top or bottom edge before the page scrolls, like vim's
 *  `scrolloff`: about eight lines, never more than a third of the scroller. */
export const SCROLL_OFF = 200;
const offFor = (height: number) => Math.min(SCROLL_OFF, height / 3);

/** The same margin for a CodeMirror editor: its own scrolling (and any scrolling parents it walks up) keeps the
 *  cursor that far from the edges. */
export const cmScrollOff = EditorView.cursorScrollMargin.of({ x: 5, y: SCROLL_OFF });

/** Where the caret (the moving end of the selection) is on screen, or null when there's nothing to measure. */
function caretRect(): { top: number; bottom: number } | null {
  const active = document.activeElement;
  if (active instanceof HTMLTextAreaElement || active instanceof HTMLInputElement)
    return active.getBoundingClientRect();
  const sel = document.getSelection();
  if (!sel || !sel.focusNode) return null;
  const r = document.createRange();
  r.setStart(sel.focusNode, sel.focusOffset);
  const rects = r.getClientRects();
  const hit = rects[rects.length - 1] ?? r.getBoundingClientRect();
  if (hit && (hit.height || hit.top)) return hit;
  // an empty line: no text to measure, so its element's first line stands in
  const el = sel.focusNode instanceof Element ? sel.focusNode : sel.focusNode.parentElement;
  if (!el) return null;
  const box = el.getBoundingClientRect(),
    lh = parseFloat(getComputedStyle(el).lineHeight) || 20;
  return { top: box.top, bottom: Math.min(box.bottom, box.top + lh) };
}

/** Keeps the caret `SCROLL_OFF` away from the scroller's edges while typing or moving with the keys. Clicks and
 *  drags don't scroll it (the text would slide out from under the pointer); the next key does. */
export function useScrollOff(scroller: RefObject<HTMLElement | null>) {
  useEffect(() => {
    let pointer = false;
    const down = () => {
      pointer = true;
    };
    const key = () => {
      pointer = false;
    };
    const on = () => {
      const el = scroller.current;
      if (pointer || !el || !el.contains(document.activeElement)) return;
      const c = caretRect();
      if (!c) return;
      const view = el.getBoundingClientRect(),
        off = offFor(el.clientHeight);
      if (c.bottom - c.top > view.height - 2 * off) return;
      if (c.top < view.top + off) el.scrollTop -= view.top + off - c.top;
      else if (c.bottom > view.bottom - off) el.scrollTop += c.bottom - (view.bottom - off);
    };
    document.addEventListener("pointerdown", down, true);
    document.addEventListener("keydown", key, true);
    document.addEventListener("selectionchange", on);
    return () => {
      document.removeEventListener("pointerdown", down, true);
      document.removeEventListener("keydown", key, true);
      document.removeEventListener("selectionchange", on);
    };
  }, [scroller]);
}
