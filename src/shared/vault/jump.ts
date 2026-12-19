import { EditorView } from "@codemirror/view";
import { fold } from "@/shared/lib/fuzzy";
import { docEditor } from "./useDocEditor";

/** Going to the place a finder hit was found in a file (app/search.ts loads this with the pick). */

/** Runs `go` with the editor once `path` is open in it (`ready` may ask for more: the scene's boxes drawn), for up to
 *  a few seconds: picking a hit opens the file first. */
export function whenOpen(path: string, go: (v: EditorView) => void, ready = () => true) {
  const until = Date.now() + 4000;
  const tick = () => {
    const v = docEditor(path);
    if (v && ready()) go(v);
    else if (Date.now() < until) setTimeout(tick, 60);
  };
  setTimeout(tick, 0);
}

/** Selects the word of `q` found at `at` (fuzzy.ts lineMatches) in an editor, in the middle of the view. */
export function selectWord(v: EditorView, at: number, q: string) {
  const from = Math.min(at, v.state.doc.length);
  const there = fold(v.state.sliceDoc(from, from + 200));
  const length = fold(q)
    .split(/\s+/)
    .find((w) => w && there.startsWith(w))?.length;
  v.dispatch({
    selection: { anchor: from, head: Math.min(from + (length ?? 0), v.state.doc.length) },
    effects: EditorView.scrollIntoView(from, { y: "center" }),
  });
  v.focus();
}
