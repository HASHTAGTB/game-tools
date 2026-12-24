import { Trash2 } from "lucide-react";
import { useEffect, useLayoutEffect, useRef, useState, type KeyboardEvent } from "react";
import { unixLines } from "@/shared/lib/utils";
import { openAnchoredMenu } from "@game-tools/ui/anchored-menu";
import type { Box } from "../../lib/blocks";
import { pastedLines, tabOrder } from "../../lib/cast";
import { fileHistoryKey } from "../../lib/codeEditor";
import {
  insertAt,
  joinSays,
  removeBox,
  setRaw,
  setSayRaw,
  setSpeaker,
  splitSay,
} from "../../lib/ops";
import {
  atEdge,
  caretCount,
  chip,
  fromDOM,
  insertAtCaret,
  insertRaw,
  isEmpty,
  markAfterCaret,
  markBeforeCaret,
  marksAt,
  onEdgeLine,
  onSpeedLabel,
  padMarks,
  pauseOf,
  plainCount,
  selRange,
  selectionText,
  setCaret,
  splitAtCaret,
  stepOutOfWrap,
  stepToText,
  toDOM,
  zwAtCaret,
} from "../../lib/richtext";
import { focusLine, idAt, useSceneUi } from "../../lib/ui";
import { useBox, useHot, type ListLayout } from "./context";
import { addAfter, addInstead, useMoves } from "./acts";
import {
  braceAtCaret,
  braceMatches,
  bracePick,
  braceUpdate,
  nudgeMark,
  openMark,
  sameMarks,
  type Brace,
  type BraceItem,
} from "./TextTools";

const OWN_TYPE = "application/x-game-tools-say";

type Say = Extract<Box, { kind: "say" }>;

/** Typing in a say box (a line, narration or a message): its text shown and written back as you go, the keys (Enter
 *  splits, Backspace joins, Tab changes who says it, …), paste, the text marks (click, Ctrl+scroll, Backspace) and
 *  the `{` menu, and the top bar's text tools acting on it while you're in it. `castHere`: who Tab steps through.
 *  Put `ref` and `handlers` on the editable element, `bind` on the box. */
export function useSayEditor(
  b: Say,
  prev: Box | null,
  next: Box | null,
  layout: ListLayout,
  castHere: (string | null)[],
) {
  const c = useBox();
  const { view, manifest } = c;
  const ref = useRef<HTMLDivElement>(null);
  const [first] = useState(() => {
    const d = document.createElement("div");
    toDOM(d, b.raw);
    return { __html: d.innerHTML };
  });
  const moves = useMoves(b, prev, next);
  const { hot, bind } = useHot();
  const [brace, setBrace] = useState<Brace | null>(null);
  const braceNow = useRef(brace);
  braceNow.current = brace;
  // one run of Tabs: the ring (this box's speaker first, then the nearest in the scene) stays put until you do anything else
  const tabRing = useRef<(string | null)[] | null>(null);
  const commitNow = useRef<() => void>(() => {});

  // the top bar's text tools act on this box while you type in it (and light up for what the caret is in); the
  // `{` menu follows the caret
  useEffect(() => {
    if (!hot) return;
    const el = ref.current!;
    const commit = () => commitNow.current();
    const leave = () => {
      const u = useSceneUi.getState();
      if (u.typing?.el === el && !u.speedOpen) useSceneUi.setState({ typing: null });
    };
    const on = () => {
      if (document.activeElement === el && el.contains(getSelection()?.anchorNode ?? null)) {
        const m = marksAt(el),
          t = useSceneUi.getState().typing;
        if (t?.el !== el || !sameMarks(t.marks, m))
          useSceneUi.setState({ typing: { el, marks: m, commit } });
      } else leave();
      if (braceNow.current) setBrace(braceUpdate(braceNow.current));
    };
    on();
    document.addEventListener("selectionchange", on);
    return () => {
      document.removeEventListener("selectionchange", on);
      leave();
    };
  }, [hot]);

  // Ctrl+scroll on a pause's or a speed's number: 0.05 steps (up: longer / faster). Not React's onWheel: that one is
  // passive, and Ctrl+scroll would zoom the page too.
  useEffect(() => {
    const el = ref.current!;
    const onWheel = (e: WheelEvent) => {
      if (!e.ctrlKey || !e.deltaY) return;
      const t = e.target as HTMLElement;
      const chipEl = t.closest<HTMLElement>(".bx-pause");
      const sp = chipEl ? null : t.closest<HTMLElement>("[data-f]");
      const hit =
        chipEl && el.contains(chipEl)
          ? nudgeMark("pause", chipEl, e.deltaY < 0 ? 1 : -1)
          : sp && el.contains(sp) && onSpeedLabel(sp, e.clientX, e.clientY)
            ? nudgeMark("speed", sp, e.deltaY < 0 ? 1 : -1)
            : false;
      if (!hit) return;
      e.preventDefault();
      commitNow.current();
    };
    el.addEventListener("wheel", onWheel, { passive: false });
    return () => el.removeEventListener("wheel", onWheel);
  }, []);

  // the box shows the file's text; while you type, it already does
  useLayoutEffect(() => {
    const el = ref.current!;
    if (fromDOM(el) !== b.raw) toDOM(el, b.raw);
  }, [b.raw]);

  const commit = () => {
    const el = ref.current!;
    if (isEmpty(el) && el.innerHTML) el.innerHTML = "";
    else padMarks(el);
    setSayRaw(view, b.from, fromDOM(el));
  };
  commitNow.current = commit;

  const pick = (it: BraceItem | undefined) => {
    if (!it || !brace) return;
    setBrace(null);
    bracePick(ref.current!, brace, it);
    commit();
  };

  /** The `{` menu while it's open: it takes the arrows, Enter, Tab and Escape. */
  const braceKey = (e: KeyboardEvent<HTMLDivElement>, open: Brace) => {
    const k = e.key,
      items = braceMatches(open.q);
    if (k === "ArrowDown" || k === "ArrowUp")
      setBrace({
        ...open,
        i: (open.i + (k === "ArrowDown" ? 1 : -1) + items.length) % items.length,
      });
    else if (k === "Enter" || k === "Tab") pick(items[open.i]);
    else if (k === "Escape") setBrace(null);
    else return false;
    e.preventDefault();
    return true;
  };

  /** Backspace at the start: an empty box goes, else it joins the line above (Delete at the end: the line below). */
  const joinKey = (e: KeyboardEvent<HTMLDivElement>, el: HTMLDivElement) => {
    if (e.key === "Backspace" && atEdge(el, "start")) {
      e.preventDefault();
      joinAbove(el);
      return true;
    }
    if (e.key === "Delete" && atEdge(el, "end")) {
      e.preventDefault();
      joinBelow();
      return true;
    }
    return false;
  };

  const joinAbove = (el: HTMLDivElement) => {
    if (isEmpty(el)) {
      const n = removeBox(view, b);
      focusLine(prev?.kind === "say" || prev?.kind === "note" ? prev.from : n, "end");
    } else if (prev?.kind === "say") {
      const gap = joinSays(view, prev, b);
      // another or Ren'Py after the text: no join, just step into the line above
      focusLine(prev.from, gap === null ? "end" : plainCount(prev.raw) + (gap ? 1 : 0));
    }
  };

  const joinBelow = () => {
    if (next?.kind !== "say") return;
    const at = plainCount(b.raw);
    const gap = joinSays(view, b, next);
    if (gap === null) focusLine(next.from, "start");
    else focusLine(b.from, at + (gap ? 1 : 0));
  };

  /** The caret around marks and the box's edges. */
  const caretKey = (e: KeyboardEvent<HTMLDivElement>, el: HTMLDivElement) => {
    if (e.ctrlKey || e.metaKey) return false;
    if (e.key === "Backspace" || e.key === "Delete") return markKey(e, el);
    if (e.key !== "ArrowLeft" && e.key !== "ArrowRight") return false;
    const dir = e.key === "ArrowLeft" ? "backward" : "forward";
    // Shift+arrow over the invisible character behind a mark: it extends over both at once
    if (e.shiftKey) {
      if (zwAtCaret(dir)) getSelection()!.modify("extend", dir, "character");
      return false;
    }
    return arrowKey(e, el, dir);
  };

  /** The invisible character behind a mark: Backspace (Delete) takes the mark itself. */
  const markKey = (e: KeyboardEvent<HTMLDivElement>, el: HTMLDivElement) => {
    const m = e.key === "Backspace" ? markBeforeCaret(el) : markAfterCaret(el);
    if (!m) return false;
    e.preventDefault();
    m.remove();
    commit();
    return true;
  };

  /** Left/Right: out of a wrap, round the box's ends, and over a mark's invisible character together with it. */
  const arrowKey = (
    e: KeyboardEvent<HTMLDivElement>,
    el: HTMLDivElement,
    dir: "backward" | "forward",
  ) => {
    if (stepOutOfWrap(el, dir)) {
      e.preventDefault();
      return true;
    }
    // Left at the start (Right at the end): round to the other end of the same box
    if (atEdge(el, dir === "backward" ? "start" : "end")) {
      e.preventDefault();
      setCaret(el, dir === "backward" ? "end" : "start");
      return true;
    }
    if (zwAtCaret(dir)) getSelection()!.modify("move", dir, "character");
    return false;
  };

  /** Enter splits the line (Ctrl+Enter: a new box after, Shift+Enter: a line break); Enter or / in an empty box
   *  makes it something else. */
  const enterKey = (e: KeyboardEvent<HTMLDivElement>, el: HTMLDivElement) => {
    const k = e.key;
    if (k !== "Enter" && !(k === "/" && isEmpty(el))) return false;
    e.preventDefault();
    if (k === "Enter" && (e.ctrlKey || e.metaKey)) addAfter(el, b, layout);
    else if (k === "Enter" && e.shiftKey) {
      insertAtCaret(el, chip("\\n"));
      commit();
    } else if (isEmpty(el)) addInstead(el, b, layout);
    else {
      const [before, after] = splitAtCaret(el);
      // the new box peels out of this one
      const at = splitSay(view, b, before, after, layout.tight);
      useSceneUi.setState({ entering: idAt(view, at) });
      focusLine(at, "start");
    }
    return true;
  };

  /** Tab / Shift+Tab: the next or previous speaker in the ring. */
  const tabKey = (el: HTMLDivElement, back: boolean) => {
    let ring = tabRing.current;
    if (!ring || !ring.includes(b.who)) {
      const pool = castHere.includes(b.who) ? castHere : [...castHere, b.who];
      const near = tabOrder(
        view.state,
        b.from,
        pool.filter((w) => w !== b.who),
      );
      ring = tabRing.current = [b.who, ...near];
    }
    const at = caretCount(el);
    setSpeaker(
      view,
      b.from,
      ring[(ring.indexOf(b.who) + (back ? -1 : 1) + ring.length) % ring.length] ?? null,
    );
    setCaret(el, at);
  };

  /** Alt+Up/Down moves the box; Up on the first line (Down on the last) goes straight to the end of the box above
   *  (below); Escape leaves. */
  const lineKey = (e: KeyboardEvent<HTMLDivElement>, el: HTMLDivElement) => {
    const k = e.key;
    if (k === "Escape") return el.blur();
    if (k !== "ArrowUp" && k !== "ArrowDown") return;
    const up = k === "ArrowUp";
    if (e.altKey) {
      e.preventDefault();
      (up ? moves.up : moves.down)?.();
      return;
    }
    if (e.shiftKey || e.ctrlKey || e.metaKey || !onEdgeLine(el, up ? "first" : "last")) return;
    if (stepToText(el, up ? "up" : "down")) e.preventDefault();
  };

  const onKeyDown = (e: KeyboardEvent<HTMLDivElement>) => {
    const el = ref.current!;
    if (brace && braceKey(e, brace)) return;
    if (fileHistoryKey(e, view)) return;
    if (enterKey(e, el)) return;
    if (e.key === "Tab") {
      e.preventDefault();
      tabKey(el, e.shiftKey);
      return;
    }
    tabRing.current = null;
    if (caretKey(e, el) || joinKey(e, el)) return;
    lineKey(e, el);
  };

  // copy and cut keep the marks (as Ren'Py text, under our own type) so a paste brings them back; other apps get plain text
  const onCopy = (e: React.ClipboardEvent<HTMLDivElement>, cut = false) => {
    const el = ref.current!,
      t = selectionText(el);
    if (!t) return;
    e.preventDefault();
    e.clipboardData.setData("text/plain", t.plain);
    e.clipboardData.setData(OWN_TYPE, t.raw);
    if (cut) {
      selRange()!.deleteContents();
      commit();
    }
  };

  const onPaste = (e: React.ClipboardEvent<HTMLDivElement>) => {
    e.preventDefault();
    const own = e.clipboardData.getData(OWN_TYPE);
    if (own && !own.includes("\n")) {
      insertRaw(ref.current!, own);
      commit();
      return;
    }
    const text = unixLines(e.clipboardData.getData("text/plain"));
    if (!text) return;
    if (!text.trim().includes("\n")) {
      // oxlint-disable-next-line typescript/no-deprecated -- the only insert that keeps the browser's undo
      document.execCommand("insertText", false, text.trim());
      return;
    }
    const lines = pastedLines(text, 0, manifest, c.cast).filter(
      (l, i, a) => l || (i > 0 && a[i - 1]),
    );
    if (isEmpty(ref.current!)) {
      setRaw(view, b.from, b.to, b.indent, lines.join("\n"));
      focusLine(b.from + lines.length - 1);
    } else {
      const n = insertAt(view, { ...layout, after: b.to }, lines);
      focusLine(n + lines.length - 1);
    }
  };

  // a click on a mark: a pause opens its slider, a speed's number its speed slider; {nw} only goes
  const onClick = (e: React.MouseEvent) => {
    const el = ref.current!,
      target = e.target as HTMLElement;
    const mark = target.closest<HTMLElement>(".bx-pause");
    if (mark && pauseOf(mark.dataset.raw!)) {
      openMark({ kind: "pause", mark, box: el, commit });
      return;
    }
    if (mark) {
      openAnchoredMenu(mark, [
        {
          icon: Trash2,
          label: "Remove",
          danger: true,
          run: () => {
            mark.remove();
            commit();
            el.focus();
          },
        },
      ]);
      return;
    }
    const sp = target.closest<HTMLElement>("[data-f]");
    if (sp && el.contains(sp) && onSpeedLabel(sp, e.clientX, e.clientY))
      openMark({ kind: "speed", mark: sp, box: el, commit });
  };

  const onInput = (e: React.InputEvent<HTMLDivElement>) => {
    commit();
    const ev = e.nativeEvent;
    if (ev.inputType === "insertText" && ev.data === "{" && !brace) setBrace(braceAtCaret());
  };

  return {
    ref,
    first,
    bind,
    brace,
    pick,
    handlers: {
      onInput,
      onKeyDown,
      onPaste,
      onCopy,
      onCut: (e: React.ClipboardEvent<HTMLDivElement>) => onCopy(e, true),
      onClick,
      onBlur: () => setBrace(null),
    },
  };
}
