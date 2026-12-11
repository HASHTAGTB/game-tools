import { ChevronDown } from "lucide-react";
import { useMemo, useState } from "react";
import { cn } from "@game-tools/ui/cn";
import { MenuMarker, MenuRule } from "@game-tools/ui/menu";
import { SearchField } from "@game-tools/ui/search-field";
import { Counts } from "./FileBox";

/** The changed files as folders, GitHub style: a filter, then the tree (folders that hold only one folder are joined:
 *  "renpy/game/scenes"). Clicking a file jumps to it; the one in view is marked. */

/** A file in the tree; its counts once its changes are worked out. */
export type TreeItem = {
  path: string;
  status: "added" | "deleted" | "changed";
  binary: boolean;
  counts?: { removed: number; added: number };
};

/** `path`: the folder's full path; `name`: what's shown (joined folders: "renpy/game/scenes"). */
type Dir = { name: string; path: string; dirs: Dir[]; files: TreeItem[] };

/** With more files than this, folders start closed. */
const MANY = 200;

function treeOf(shown: TreeItem[]): Dir {
  const root: Dir = { name: "", path: "", dirs: [], files: [] };
  for (const s of shown) {
    const parts = s.path.split("/");
    let at = root;
    for (const p of parts.slice(0, -1)) {
      let next = at.dirs.find((d) => d.name === p);
      if (!next)
        at.dirs.push(
          (next = { name: p, path: at.path ? `${at.path}/${p}` : p, dirs: [], files: [] }),
        );
      at = next;
    }
    at.files.push(s);
  }
  const join = (d: Dir): Dir => {
    let out = { ...d, dirs: d.dirs.map(join) };
    while (out.files.length === 0 && out.dirs.length === 1 && out.name)
      out = { ...out.dirs[0], name: `${out.name}/${out.dirs[0].name}` };
    return out;
  };
  return join(root);
}

export function FileTree({
  shown,
  current,
  onOpen,
}: {
  shown: TreeItem[];
  current: string;
  onOpen: (path: string) => void;
}) {
  const [filter, setFilter] = useState("");
  const q = filter.trim().toLowerCase();
  const tree = useMemo(
    () => treeOf(q ? shown.filter((s) => s.path.toLowerCase().includes(q)) : shown),
    [shown, q],
  );
  return (
    <nav aria-label="Changed files" className="flex min-h-0 flex-1 flex-col">
      {shown.length > 6 && (
        <SearchField
          value={filter}
          onValueChange={setFilter}
          placeholder="Filter files"
          className="mx-3 mb-2"
        />
      )}
      <MenuRule className="mx-3 min-h-0 flex-1 overflow-y-auto pb-3">
        <DirItems
          dir={tree}
          depth={0}
          current={current}
          onOpen={onOpen}
          closed={shown.length > MANY && !q}
        />
      </MenuRule>
    </nav>
  );
}

const pad = (depth: number) => ({ paddingLeft: `${0.5 + depth * 0.875}rem` });

type Level = {
  dir: Dir;
  depth: number;
  current: string;
  onOpen: (path: string) => void;
  /** folders start closed */
  closed: boolean;
};

/** The file in view stays in view in the tree too. */
const keepInView = (el: HTMLLIElement | null) => el?.scrollIntoView({ block: "nearest" });

function DirItems({ dir, depth, current, onOpen, closed }: Level) {
  return (
    <>
      {dir.dirs.map((d) => (
        <Folder
          key={d.name}
          dir={d}
          depth={depth}
          current={current}
          onOpen={onOpen}
          closed={closed}
        />
      ))}
      {dir.files.map((s) => {
        const active = s.path === current;
        const name = s.path.slice(s.path.lastIndexOf("/") + 1);
        return (
          <li key={s.path} ref={active ? keepInView : undefined} className="relative">
            {active && <MenuMarker layoutId="diff-file" />}
            <button
              type="button"
              aria-current={active || undefined}
              onClick={() => onOpen(s.path)}
              title={s.path}
              style={pad(depth)}
              className={cn(
                "flex h-7 w-full items-center gap-2 rounded-md pr-2 text-left font-talk text-sm transition-colors hover:bg-paper/5",
                active ? "text-paper" : "text-bone",
              )}
            >
              <span
                className={cn(
                  "min-w-0 flex-1 truncate",
                  s.status === "deleted" && "line-through decoration-taupe",
                )}
              >
                {name}
              </span>
              {s.binary ? (
                <span className="text-xs text-taupe">file</span>
              ) : (
                s.counts && <Counts removed={s.counts.removed} added={s.counts.added} />
              )}
            </button>
          </li>
        );
      })}
    </>
  );
}

function Folder({ dir, depth, current, onOpen, closed }: Level) {
  // a closed folder opens by itself when the file in view is in it
  const holds = current.startsWith(`${dir.path}/`);
  const [open, setOpen] = useState(!closed || holds);
  const [seen, setSeen] = useState(holds);
  if (holds !== seen) {
    setSeen(holds);
    if (holds) setOpen(true);
  }
  return (
    <li>
      <button
        type="button"
        aria-expanded={open}
        onClick={() => setOpen((v) => !v)}
        style={pad(depth)}
        className="flex h-7 w-full items-center gap-1 rounded-md pr-2 text-left font-talk text-sm text-taupe transition-colors hover:bg-paper/5 hover:text-bone"
      >
        <ChevronDown
          className={cn("h-3.5 w-3.5 shrink-0 transition-transform", !open && "-rotate-90")}
        />
        <span className="truncate">{dir.name}</span>
      </button>
      {open && (
        <ul>
          <DirItems dir={dir} depth={depth + 1} current={current} onOpen={onOpen} closed={closed} />
        </ul>
      )}
    </li>
  );
}
