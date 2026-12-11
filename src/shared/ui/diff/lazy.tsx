import { useEffect, useRef, useState, type ReactNode, type RefObject } from "react";
import { compareFile, type FileCompare, type Names } from "@/shared/lib/diff/files";
import type { Shown } from "./FileBox";
import { blocksOf } from "./rows";

/** The Changes view's files, drawn only when needed: a file's changes are worked out once (and kept) and drawn
 *  only while near the screen; further away it's an empty box of the height it had. */

/** A file's rows, worked out once per file version (and per names, for a merge's JSON read by meaning). */
const cache = new WeakMap<Names, WeakMap<FileCompare, Shown>>();
export function shownOf(f: FileCompare, names: Names, raw: boolean): Shown {
  let byFile = cache.get(names);
  if (!byFile) cache.set(names, (byFile = new WeakMap()));
  let s = byFile.get(f);
  if (!s) {
    const file = compareFile(f, names, raw);
    byFile.set(f, (s = { file, ...blocksOf(file) }));
  }
  return s;
}

/** A file's rows if they're worked out already (nothing is worked out here). */
export const peekShown = (f: FileCompare, names: Names) => cache.get(names)?.get(f);

const GUESS = 120;

/** One file's place in the pane: drawn (`render`) while near the screen, else an empty box as high as it last was. */
export function FileSlot({
  file,
  pane,
  heights,
  render,
}: {
  file: FileCompare;
  pane: RefObject<HTMLElement | null>;
  heights: Map<string, number>;
  render: (f: FileCompare) => ReactNode;
}) {
  const ref = useRef<HTMLDivElement>(null);
  const [near, setNear] = useState(false);
  useEffect(() => {
    const el = ref.current;
    if (!el) return;
    const io = new IntersectionObserver(([e]) => setNear(e.isIntersecting), {
      root: pane.current,
      rootMargin: "1500px 0px",
    });
    io.observe(el);
    return () => io.disconnect();
  }, [pane]);
  useEffect(() => {
    const el = ref.current;
    if (!el || !near) return;
    const ro = new ResizeObserver(() => heights.set(file.path, el.offsetHeight));
    ro.observe(el);
    return () => ro.disconnect();
  }, [near, heights, file.path]);
  return (
    <div
      ref={ref}
      data-path={file.path}
      className="mt-4 scroll-mt-12"
      style={near ? undefined : { height: heights.get(file.path) ?? GUESS }}
    >
      {near ? (
        render(file)
      ) : (
        <div className="h-full rounded-md border border-ink-line/60">
          <div className="flex h-11 items-center truncate rounded-t-md border-b border-ink-line/60 bg-ink-2/60 px-4 font-talk text-sm text-taupe">
            {file.path}
          </div>
        </div>
      )}
    </div>
  );
}
