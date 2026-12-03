import type { Range } from "@codemirror/state";
import {
  type EditorView,
  Decoration,
  ViewPlugin,
  type DecorationSet,
  type ViewUpdate,
} from "@codemirror/view";
import { spanMark } from "./codeEditor";
import { manifestField, scriptField, setManifest } from "./editorState";
import { highlight } from "./highlight";
import { whoColor } from "./look";
import { inScript } from "./script";

/** The source view: the raw file, its Ren'Py coloured (lib/highlight.ts), speakers in their colour. The script sits
 *  in a frame; the `##` header above it is dimmed. */
export const sourceView = ViewPlugin.fromClass(
  class {
    decorations: DecorationSet;
    constructor(view: EditorView) {
      this.decorations = this.build(view);
    }
    update(u: ViewUpdate) {
      if (
        u.docChanged ||
        u.viewportChanged ||
        u.transactions.some((t) => t.effects.some((e) => e.is(setManifest)))
      )
        this.decorations = this.build(u.view);
    }
    build(view: EditorView) {
      const out: Range<Decoration>[] = [];
      const s = view.state.field(scriptField);
      const m = view.state.field(manifestField);
      const { doc } = view.state;
      // the whole script at once (a python block's state carries over lines); only visible lines get marks
      const first = s.layout.first,
        last = doc.lines;
      const spans =
        first <= last ? highlight(s.lines.slice(first - 1, last), (id) => whoColor(m, id)) : [];
      for (const { from, to } of view.visibleRanges) {
        for (let pos = from; pos <= to;) {
          const L = doc.lineAt(pos);
          pos = L.to + 1;
          if (!inScript(s.layout, L.number))
            out.push(Decoration.line({ class: "cm-src-outside" }).range(L.from));
          else {
            out.push(Decoration.line({ class: codeClass(L.number, first, last) }).range(L.from));
            for (const x of spans[L.number - first] ?? [])
              out.push(spanMark(x).range(L.from + x.from, L.from + x.to));
          }
        }
      }
      return Decoration.set(out, true);
    }
  },
  { decorations: (v) => v.decorations },
);

/** A script line's class: the first and last ones round the block off. */
function codeClass(n: number, first: number, last: number) {
  let cls = "cm-src-code";
  if (n === first) cls += " cm-src-code-first";
  if (n === last) cls += " cm-src-code-last";
  return cls;
}
