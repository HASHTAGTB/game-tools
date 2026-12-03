import { StickyNote } from "lucide-react";
import { defaultKeymap } from "@codemirror/commands";
import { Annotation, EditorState, Prec } from "@codemirror/state";
import { drawSelection, EditorView, keymap, placeholder } from "@codemirror/view";
import { useEffect, useEffectEvent, useLayoutEffect, useRef } from "react";
import { cn } from "@/shared/lib/utils";
import type { Box } from "../../lib/blocks";
import {
  fileHistoryKey,
  fileHistoryKeys,
  newline,
  rawColours,
  rawIndent,
  rawTheme,
  recolour,
  tabKeys,
} from "../../lib/codeEditor";
import { rawText, removeBox, setNote, setRaw } from "../../lib/ops";
import { focusLine, isRaw, markRaw } from "../../lib/ui";
import { stepToText } from "../../lib/richtext";
import { follow, useBox, type ListLayout } from "./context";
import { problemsOf } from "./kinds";
import { Acts, addAfter, Problems, useMoves } from "./acts";
import { cmScrollOff } from "@/shared/ui/scrollOff";

type Props<K extends Box["kind"]> = {
  box: Extract<Box, { kind: K }>;
  prev: Box | null;
  next: Box | null;
  layout: ListLayout;
};

const PLACEHOLDER = "A note for the team (the game ignores it)";

/** The wrapper sizes the textarea from its `data-value` (.bx-grow), so it follows what's typed, not what's drawn. */
const grow = (el: HTMLTextAreaElement) => {
  (el.parentElement as HTMLElement).dataset.value = el.value || PLACEHOLDER;
};

/** A note for the team (`# …`): the game ignores it. */
export function NoteBox({ box: b, prev, next, layout }: Props<"note">) {
  const { view } = useBox();
  const ref = useRef<HTMLTextAreaElement>(null);
  const moves = useMoves(b, prev, next);
  const lone = b.from === b.to;
  // The textarea keeps its own text: while you type, the boxes only get the file's new text once you pause (see
  // showLater in Editor.tsx), and a controlled `value` would put the old text back after every key. A change from
  // elsewhere (undo, the source view) still comes in here.
  useLayoutEffect(() => {
    const el = ref.current;
    if (el && el.value !== b.text) {
      el.value = b.text;
      grow(el);
    }
  }, [b.text]);
  return (
    <div className="bx-box bx-note" data-line={b.from} data-from={b.from} data-to={b.to}>
      <StickyNote strokeWidth={2.25} />
      {/* grows with its text by CSS alone (see .bx-grow): nothing is measured, in any browser */}
      <div className="bx-grow" data-value={b.text || PLACEHOLDER}>
        <textarea
          ref={ref}
          rows={1}
          defaultValue={b.text}
          data-text
          placeholder={PLACEHOLDER}
          spellCheck
          readOnly={!lone}
          title={lone ? undefined : "A note of several lines: edit it in the source view (Ctrl+E)"}
          onFocus={() => follow(view, b.from)}
          onChange={(e) => {
            grow(e.target);
            setNote(view, b.from, e.target.value);
          }}
          onKeyDown={(e) => {
            if (fileHistoryKey(e, view)) return;
            const el = e.currentTarget;
            if (e.key === "Enter") {
              e.preventDefault();
              if (e.ctrlKey || e.metaKey) addAfter(el, b, layout);
              return;
            }
            if (e.key === "Backspace" && !el.value) {
              e.preventDefault();
              const n = removeBox(view, b);
              focusLine(prev ? prev.from : n);
              return;
            }
            if (e.altKey && (e.key === "ArrowUp" || e.key === "ArrowDown")) {
              e.preventDefault();
              (e.key === "ArrowUp" ? moves.up : moves.down)?.();
              return;
            }
            // Up on the first line (or Down on the last): to the box above (or below), as in a line's text
            const up = e.key === "ArrowUp",
              down = e.key === "ArrowDown";
            if (
              (up || down) &&
              !e.shiftKey &&
              el.selectionStart === el.selectionEnd &&
              !(
                up ? el.value.slice(0, el.selectionStart) : el.value.slice(el.selectionEnd)
              ).includes("\n") &&
              stepToText(el, up ? "up" : "down")
            )
              e.preventDefault();
            // Left at the start (Right at the end): round to the other end of the same note
            const left = e.key === "ArrowLeft",
              right = e.key === "ArrowRight";
            if (
              (left || right) &&
              !e.shiftKey &&
              !e.ctrlKey &&
              !e.metaKey &&
              el.selectionStart === el.selectionEnd &&
              el.selectionStart === (left ? 0 : el.value.length)
            ) {
              e.preventDefault();
              const at = left ? el.value.length : 0;
              el.setSelectionRange(at, at);
            }
          }}
        />
      </div>
      <Acts box={b} prev={prev} next={next} />
    </div>
  );
}

/** Ren'Py as it is: what the box view doesn't draw (python, screens, statements it doesn't know), a box asked to be
 *  shown so, or a new one from the Add menu. Its own small CodeMirror editor, coloured like the source view (same look). A new box holds `pass` until something is typed (so the script stays valid); it shows empty.
 *
 *  The editor keeps its own text and writes it to the file as it changes; the file gets it tidied (lines of only
 *  spaces empty, no blank lines at the end), so an Enter on the last line, or a fresh indent, stays in the box until
 *  something is typed there. Only a change from elsewhere (undo, the source view) replaces the box's text. */
export function RawBox({ box: b, prev, next }: Props<"raw">) {
  const c = useBox();
  const host = useRef<HTMLDivElement>(null);
  const cm = useRef<EditorView | null>(null);
  const file = rawText(c.view, b.from, b.to, b.indent);
  const fresh = file === "pass" && isRaw(c.view, b.from);
  const text = fresh ? "" : file;
  // the lines this box has in the file: from what was drawn, or what it just wrote (before it's drawn again)
  const span = useRef({ from: b.from, to: b.to, drawn: `${b.from}:${b.to}` });
  if (span.current.drawn !== `${b.from}:${b.to}`)
    span.current = { from: b.from, to: b.to, drawn: `${b.from}:${b.to}` };
  const live = useRef({ c, b, prev });
  live.current = { c, b, prev };
  const initial = useEffectEvent(() => ({ text, fresh }));

  useEffect(() => {
    const start = initial();
    const write = (v: string) => {
      const { c, b } = live.current,
        s = span.current;
      const out = tidy(v) || "pass";
      setRaw(c.view, s.from, s.to, b.indent, out);
      s.to = s.from + out.split("\n").length - 1;
      markRaw(c.view, s.from, true);
    };
    const keys = keymap.of([
      ...fileHistoryKeys(() => live.current.c.view),
      { key: "Enter", run: newline },
      ...tabKeys,
      {
        key: "Backspace",
        run: () => {
          if (v.state.doc.length) return false;
          const { c, b, prev } = live.current;
          markRaw(c.view, b.from, false);
          const n = removeBox(c.view, b);
          focusLine(prev ? prev.from : n);
          return true;
        },
      },
    ]);
    const v = new EditorView({
      parent: host.current!,
      state: EditorState.create({
        doc: start.text,
        extensions: [
          Prec.high(keys),
          keymap.of(defaultKeymap),
          drawSelection(),
          rawIndent,
          rawColours(() => live.current.c.manifest),
          rawTheme,
          cmScrollOff,
          placeholder(start.fresh ? "Ren'Py, as you'd write it in the game" : ""),
          EditorView.contentAttributes.of({
            "data-text": "",
            "aria-label": "Ren'Py",
            spellcheck: "false",
          }),
          EditorView.updateListener.of((u) => {
            if (u.focusChanged && u.view.hasFocus) follow(live.current.c.view, live.current.b.from);
            if (u.docChanged && !u.transactions.some((t) => t.annotation(fromFile)))
              write(u.state.doc.toString());
          }),
        ],
      }),
    });
    cm.current = v;
    return () => {
      v.destroy();
      cm.current = null;
    };
  }, []);

  // the file changed from elsewhere: take its text (the caret stays where it was, as far as it can)
  useEffect(() => {
    const v = cm.current;
    if (!v || tidy(v.state.doc.toString()) === text) return;
    const head = Math.min(v.state.selection.main.head, text.length);
    v.dispatch({
      changes: { from: 0, to: v.state.doc.length, insert: text },
      selection: { anchor: head },
      annotations: fromFile.of(true),
    });
  }, [text]);
  useEffect(() => {
    cm.current?.dispatch({ effects: recolour.of(null) });
  }, [c.manifest]);

  return (
    <div
      className={cn("bx-box bx-raw", b.bad && "bx-bad")}
      data-line={b.from}
      data-from={b.from}
      data-to={b.to}
    >
      <span
        className="bx-who"
        title={
          b.as
            ? "Shown as Ren'Py (only here, until you switch it back)"
            : "Ren'Py the editor shows as it is"
        }
      >
        Ren'Py
      </span>
      <div ref={host} className="bx-code" />
      <Problems list={problemsOf(c, b)} />
      <Acts box={b} prev={prev} next={next} />
    </div>
  );
}

/** A change the box takes from the file (not one to write back). */
const fromFile = Annotation.define<boolean>();

/** The box's text as the file keeps it: lines of only spaces empty, no blank lines at the end. */
const tidy = (v: string) =>
  v
    .split("\n")
    .map((l) => (l.trim() ? l : ""))
    .join("\n")
    .replace(/\n+$/, "");
