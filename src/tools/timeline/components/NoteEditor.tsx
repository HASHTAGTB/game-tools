import { useEffect, useRef } from "react";
import { defaultKeymap, history, historyKeymap } from "@codemirror/commands";
import { highlightSelectionMatches, search, searchKeymap } from "@codemirror/search";
import { EditorState } from "@codemirror/state";
import { drawSelection, EditorView, keymap, placeholder } from "@codemirror/view";
import { AnchoredMenuHost } from "@game-tools/ui/anchored-menu";
import { flowEditorTheme } from "@/shared/vault/editorTheme";
import { putText } from "@/shared/vault/useDocEditor";
import { formatTracker, publish } from "@/tools/notes/lib/format";
import { linkClicks, markdownKeys, MODES, notesMarkdown } from "@/tools/notes/lib/markdown";

/** A page's note (Markdown), in the Notes tool's editor: Live Preview, tables, the same keys and links. It grows with
 *  its text inside the reader page, which does the scrolling. It keeps its own text while you type; when `value`
 *  changes from outside (undo on the board, someone else's edit), only the lines that differ are put in. */
export function NoteEditor({
  value,
  onChange,
  onOpenLink,
  hint,
}: {
  value: string;
  onChange: (text: string) => void;
  /** A [[wikilink]] (or a relative Markdown link) was followed. */
  onOpenLink: (target: string) => void;
  /** Shown while it's empty. */
  hint: string;
}) {
  const host = useRef<HTMLDivElement>(null);
  const view = useRef<EditorView | null>(null);
  const live = useRef({ onChange, onOpenLink });
  live.current = { onChange, onOpenLink };
  /** True while `value` is being put in, so that isn't handed back as an edit. */
  const putting = useRef(false);
  /** What it starts with; later changes to `value` go in below (`hint` only changes with the page, which makes a new
   *  editor: the Reader is keyed by what it reads). */
  const first = useRef({ value, hint });

  useEffect(() => {
    const v = new EditorView({
      parent: host.current!,
      state: EditorState.create({
        doc: first.current.value,
        extensions: [
          highlightSelectionMatches(),
          notesMarkdown,
          MODES.live,
          placeholder(first.current.hint),
          markdownKeys,
          linkClicks(() => live.current.onOpenLink),
          formatTracker,
          history(),
          drawSelection(),
          search({ top: true }),
          EditorView.lineWrapping,
          flowEditorTheme,
          keymap.of([...searchKeymap, ...historyKeymap, ...defaultKeymap]),
          EditorView.updateListener.of((u) => {
            if (u.docChanged && !putting.current) live.current.onChange(u.state.doc.toString());
          }),
        ],
      }),
    });
    view.current = v;
    publish(v);
    return () => {
      v.destroy();
      view.current = null;
      publish(null);
    };
  }, []);

  useEffect(() => {
    const v = view.current;
    const now = v?.state.doc.toString();
    // a note of only blanks isn't kept (setNote), so `value` stays "" while you start one with Enter or a space
    if (!v || now === value || (!value && !now!.trim())) return;
    putting.current = true;
    try {
      putText(v, value);
    } finally {
      putting.current = false;
    }
  }, [value]);

  return (
    <>
      <div ref={host} className="rd-note-editor" />
      <AnchoredMenuHost />
    </>
  );
}
