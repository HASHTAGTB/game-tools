import { useEffect, useRef } from "react";
import { highlightSelectionMatches } from "@codemirror/search";
import { placeholder } from "@codemirror/view";
import { formatTracker, publish } from "../lib/format";
import { linkClicks, markdownKeys, MODES, modeSlot, notesMarkdown } from "../lib/markdown";
import { AnchoredMenuHost } from "@game-tools/ui/anchored-menu";
import { useDocEditor } from "@/shared/vault/useDocEditor";
import { useNotes, type ViewMode } from "../state";

/** Markdown editor (CodeMirror 6, the editor Obsidian is built on), in Live Preview or Source mode. Either way the text
 *  stays exactly as written, so the notes keep working in Obsidian. One editor state per note, so undo history survives
 *  switching notes. The setup itself is in ../lib/markdown.ts (the Timeline's notes use it too). */

/** The open note (from the Notes store). */
type Props = {
  mode: ViewMode;
  /** A link was followed: a wikilink target or a relative Markdown link (external URLs open in a new tab here). */
  onOpenLink: (target: string) => void;
};

export function Editor({ mode, onOpenLink }: Props) {
  const follow = useRef(onOpenLink);
  follow.current = onOpenLink;
  const modeNow = useRef(mode);
  modeNow.current = mode;

  const { host, view } = useDocEditor({
    tool: "notes",
    store: useNotes,
    extensions: [
      highlightSelectionMatches(),
      notesMarkdown,
      modeSlot.of(MODES[mode]),
      placeholder("Start writing…"),
      markdownKeys,
      linkClicks(() => follow.current),
      formatTracker,
    ],
    onLoad: (v) => {
      v.dispatch({ effects: modeSlot.reconfigure(MODES[modeNow.current]) }); // a kept state may be in the other mode
      publish(v);
      // not while a name is edited in the tree: double-clicking a note opens it and starts renaming it
      if (!useNotes.getState().renaming) v.focus();
    },
    onClose: () => publish(null),
  });

  useEffect(() => {
    view.current?.dispatch({ effects: modeSlot.reconfigure(MODES[mode]) });
  }, [mode, view]);

  return (
    <>
      <div ref={host} className="h-full min-h-0" />
      <AnchoredMenuHost />
    </>
  );
}
