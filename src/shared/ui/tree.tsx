import {
  createContext,
  useContext,
  useMemo,
  useRef,
  useState,
  type CSSProperties,
  type DragEvent,
  type ReactNode,
} from "react";
import { cn } from "@game-tools/ui/cn";
import { Fold, FoldChevron, FoldList } from "@game-tools/ui/collapsible";
import { useAskDialog, type Ask } from "@game-tools/ui/confirm";
import { InlineRename } from "@game-tools/ui/field";
import { hoverActions, MenuMarker } from "@game-tools/ui/menu";
import { MotionItem } from "@game-tools/ui/motion-list";
import { ListMenu, useHitMenu } from "./item-actions";

/* A sidebar tree (Notes' folders and notes, Scenes' chapters and scenes): compact rows, a group (folder, chapter) opens
   and closes under a chevron with a thin rule down its rows, rows are dragged onto groups to move them. The menu
   list's counterpart is menu-list.tsx (Timeline, Prompt Builder). Both:
   - fold their groups only while there are two or more (Notes' folders always: a folder is a place, not a section);
   - keep the rows that matter in sight in a closed group (here: the open file, and the folders on the way to it);
   - put a row's actions on it while hovered and in its right-click menu (item-actions.tsx), and ask before deleting;
   - put the list's own actions (new) in its title, shown while it's hovered.
   The tool draws its rows (TreeItem) itself, so each picks its own state and typing elsewhere redraws none. */

const INDENT = 14;
/** Left padding of a top-level row. */
const BASE = 12;
/** A chevron and its gap: where a group's name starts, and every other row's. */
const CHEVRON = 18;
/** Where the text of a row at `depth` starts (before the chevron). */
const padOf = (depth: number) => BASE + depth * INDENT;
/** Where the menu rule of rows at `depth` runs (each group level has its own, under its group's chevron). */
const ruleX = (depth: number) => BASE - INDENT + 6 + depth * INDENT;

const TreeCtx = createContext<{
  row: (hit: unknown) => () => void;
  ask: (a: Ask) => void;
  dragging: boolean;
} | null>(null);

/** For rows of a TreeList: `ask` opens its "are you sure?" dialog. */
export const useTree = () => useContext(TreeCtx)!;

/** The tree: its rows (or that there are none yet), the right-click menu for the row that was right-clicked (or the
 *  empty space: null), the delete dialog, and dropping dragged rows (`drag.list`). While `busy` the menu only says
 *  so. `rootDrop`: something can be dropped on the empty space now. */
export function TreeList({
  label,
  noun,
  loading,
  empty,
  busy,
  menu,
  drag,
  rootDrop,
  children,
}: {
  label: string;
  noun: string;
  loading: boolean;
  empty: boolean;
  busy?: string | null;
  /** `hit`: what the right-clicked row passed as its `hit` (null: the empty space). */
  menu: (hit: unknown) => ReactNode;
  drag: Pick<TreeDrag<unknown>, "list" | "dragging">;
  rootDrop?: boolean;
  children: ReactNode;
}) {
  const hits = useHitMenu<unknown>(always);
  const { ask, dialog } = useAskDialog();
  const dragging = drag.dragging !== null;
  const { row } = hits;
  const ctx = useMemo(() => ({ row, ask, dragging }), [row, ask, dragging]);
  return (
    <TreeCtx value={ctx}>
      <ListMenu
        className={cn("transition-colors", rootDrop && "bg-caramel/8")}
        onContextMenu={hits.onContextMenu}
        {...drag.list}
        menu={
          busy ? <p className="px-2.5 py-1.5 text-sm text-taupe">{busy}</p> : menu(hits.menuFor)
        }
      >
        {loading ? (
          <p className="px-6 font-talk text-sm text-taupe">Loading…</p>
        ) : empty ? (
          <p className="px-6 font-talk text-sm text-taupe">
            No {noun}s here yet. Right-click for a new one.
          </p>
        ) : (
          // a row made, moved or renamed drops in, a deleted one crumples (the tool's MotionLists)
          <ul role="tree" aria-label={label} className="relative">
            {children}
          </ul>
        )}
      </ListMenu>
      {dialog}
    </TreeCtx>
  );
}

const always = () => true;

type DataAttrs = { [k: `data-${string}`]: string | undefined };

/** One row's line. A group's (`group`) has a chevron while it can close (`onToggle`) and the heading's look; a file's
 *  has the open file's marker (`active`, sliding between rows by `markerId`). */
type LineProps = {
  depth: number;
  label: ReactNode;
  title?: string;
  group?: { open: boolean; onToggle?: () => void; muted?: boolean };
  active?: boolean;
  markerId?: string;
  /** Something can be dropped into it now. */
  drop?: boolean;
  /** It's being dragged (or what it's in is). */
  faded?: boolean;
  /** It can be dragged: its id goes in the drag's data. */
  drag?: { id: string; onStart: () => void; onEnd: () => void };
  onOpen?: () => void;
  /** Double-click. */
  onRename?: () => void;
  renaming?: {
    value: string;
    label: string;
    onCommit: (v: string) => void;
    onCancel: () => void;
  } | null;
  /** Its icon buttons, shown while it's hovered (not while renaming or dragging). */
  hover?: ReactNode;
  /** What its right-click menu is for. */
  hit?: unknown;
} & DataAttrs;

function TreeLine({
  depth,
  active,
  markerId,
  drop,
  faded,
  renaming,
  hover,
  hit,
  label,
  title,
  group,
  drag,
  onOpen,
  onRename,
  ...data
}: LineProps) {
  const tree = useTree();
  const name = { depth, label, title, group, active, drag, onOpen, onRename };
  return (
    <div
      {...data}
      onContextMenu={hit === undefined ? undefined : tree.row(hit)}
      className={cn("group/row relative flex h-7 items-center pr-2", faded && "opacity-40")}
    >
      <LineMarks active={active} markerId={markerId} depth={depth} drop={drop} />
      {renaming ? (
        <LineRename renaming={renaming} depth={depth} group={group} />
      ) : (
        <LineButton {...name} />
      )}
      {hover && !renaming && !tree.dragging && <span className={hoverActions}>{hover}</span>}
    </div>
  );
}

/** On a row: the open file's marker, the drop ring. */
function LineMarks({
  active,
  markerId,
  depth,
  drop,
}: Pick<LineProps, "active" | "markerId" | "depth" | "drop">) {
  return (
    <>
      {active && (
        // the signature moment: the marker slides along the rules to the file that was just opened
        <MenuMarker layoutId={markerId} className="z-10" style={{ left: ruleX(depth) - 1 }} />
      )}
      {drop && <DropRing />}
    </>
  );
}

/** A row's name as a field, where the name was. */
const LineRename = ({
  renaming,
  depth,
  group,
}: Required<Pick<LineProps, "renaming">> & Pick<LineProps, "depth" | "group">) => (
  <InlineRename
    {...renaming!}
    className={group ? "font-sans" : "font-talk"}
    style={{ paddingLeft: padOf(depth) + (group?.onToggle ? 0 : CHEVRON) }}
  />
);

/** A row's name: click opens it (a group: opens or closes it), double-click renames it, drag moves it. */
function LineButton({
  depth,
  label,
  title,
  group,
  active,
  drag,
  onOpen,
  onRename,
}: Pick<
  LineProps,
  "depth" | "label" | "title" | "group" | "active" | "drag" | "onOpen" | "onRename"
>) {
  const chevron = !!group?.onToggle;
  return (
    <button
      draggable={!!drag}
      onDragStart={
        drag &&
        ((e) => {
          e.dataTransfer.effectAllowed = "move";
          e.dataTransfer.setData("text/plain", drag.id);
          drag.onStart();
        })
      }
      onDragEnd={drag?.onEnd}
      onClick={group ? group.onToggle : onOpen}
      onDoubleClick={onRename}
      title={title}
      className={cn(
        "relative flex h-full min-w-0 flex-1 items-center gap-1 text-left text-base transition-colors",
        lineTone(group, active),
      )}
      style={{ paddingLeft: padOf(depth) }}
    >
      {group && chevron && <FoldChevron open={group.open} className="text-taupe" />}
      <span
        className={cn("truncate", !chevron && "pl-[18px]", group?.muted && "italic text-taupe")}
      >
        {label}
      </span>
    </button>
  );
}

/** A group's heading in the heading font; a file dim until hovered, bright while open. */
const lineTone = (group: LineProps["group"], active: boolean | undefined) =>
  group
    ? cn("font-sans text-bone", group.onToggle && "hover:text-paper")
    : cn("font-talk", active ? "text-paper" : "text-bone/75 hover:text-paper");

/** One row: its line, folding away while `shut` (left out at the top level, which never closes), and an open group's
 *  rows (TreeKids). Put it straight into a MotionList (it passes its `ref` on). */
export function TreeItem({
  line,
  shut,
  expanded,
  selected,
  kids,
  ref,
  ...data
}: {
  line: LineProps;
  shut?: boolean;
  /** A group: whether it's open. */
  expanded?: boolean;
  selected?: boolean;
  kids?: ReactNode;
  ref?: React.Ref<HTMLLIElement>;
} & DataAttrs) {
  return (
    <MotionItem
      ref={ref}
      role="treeitem"
      aria-expanded={expanded}
      aria-selected={selected}
      {...data}
    >
      {shut === undefined ? (
        <TreeLine {...line} />
      ) : (
        <Fold open={!shut}>
          <TreeLine {...line} />
        </Fold>
      )}
      {kids}
    </MotionItem>
  );
}

/** A group's rows at `depth`, on their rule: there while `show` (open, or holding the open file). The rule lights up
 *  while something can be dropped in (`drop`), and is brighter while the open file is right in it (`holdsOpen`). */
export function TreeKids({
  show,
  depth,
  drop,
  holdsOpen,
  children,
}: {
  show: boolean;
  depth: number;
  drop: boolean;
  holdsOpen: boolean;
  children: ReactNode;
}) {
  return (
    <FoldList show={show} role="group" className="relative">
      <GroupRule drop={drop} holdsOpen={holdsOpen} style={{ left: ruleX(depth) }} />
      {children}
    </FoldList>
  );
}

/** A line of text where a row would be, at `depth` ("…" while a folder is listed, "empty"). */
export function TreeNote({
  depth,
  shut,
  italic,
  children,
}: {
  depth: number;
  shut: boolean;
  italic?: boolean;
  children: ReactNode;
}) {
  return (
    <li>
      <Fold open={!shut}>
        <p
          className={cn("h-7 font-talk text-sm leading-7 text-taupe", italic && "italic")}
          style={{ paddingLeft: padOf(depth) + CHEVRON }}
        >
          {children}
        </p>
      </Fold>
    </li>
  );
}

/** The ring on a row (a folder, a chapter) while something can be dropped into it. */
const DropRing = () => (
  <span
    aria-hidden
    className="absolute inset-y-0.5 left-2 right-2 rounded-md bg-caramel/20 ring-2 ring-caramel"
  />
);

/** The thin menu rule down a group's rows: caramel while something can be dropped in, brighter while the open file
 *  is in it. */
function GroupRule({
  drop,
  holdsOpen,
  style,
}: {
  drop: boolean;
  holdsOpen: boolean;
  style?: CSSProperties;
}) {
  return (
    <span
      aria-hidden
      className={cn(
        "absolute inset-y-1 w-0.5 transition-colors",
        drop ? "bg-caramel" : holdsOpen ? "bg-bone/40" : "bg-bone/15",
      )}
      style={style}
    />
  );
}

/** While dragging: hovering a closed group for a moment opens it, so you can drop into it. Call `over` with the group
 *  under the pointer (null if none, or it's open); `reset` when the drag ends. */
function useHoverOpen(open: (id: string) => void, ms = 700) {
  const timer = useRef<ReturnType<typeof setTimeout>>(undefined);
  const at = useRef<string | null>(null);
  return {
    over(closed: string | null) {
      if (closed === at.current) return;
      clearTimeout(timer.current);
      at.current = closed;
      if (closed) timer.current = setTimeout(() => open(closed), ms);
    },
    reset() {
      clearTimeout(timer.current);
      at.current = null;
    },
  };
}

/** Dragging rows onto groups (or the empty space) to move them. `D`: what's dragged; targets are ids the tool finds
 *  under the pointer (`targetAt`, null: nothing to drop on). Hovering a closed group (`closedAt`) opens it after a
 *  moment (`open`). Put `list` on the TreeList, `start`/`end` on the rows. */
export function useTreeDrag<D>({
  targetAt,
  canDrop,
  closedAt,
  open,
  drop,
}: {
  targetAt: (el: EventTarget | null) => string | null;
  canDrop: (d: D, target: string) => boolean;
  closedAt: (el: EventTarget | null) => string | null;
  open: (id: string) => void;
  drop: (d: D, target: string) => void;
}) {
  const [dragging, setDragging] = useState<D | null>(null);
  const [target, setTarget] = useState<string | null>(null);
  const hoverOpen = useHoverOpen(open);
  const end = () => {
    setDragging(null);
    setTarget(null);
    hoverOpen.reset();
  };
  return {
    dragging,
    target,
    start: (d: D) => setDragging(d),
    end,
    list: {
      onDragOver: (e: DragEvent) => {
        const t = targetAt(e.target);
        if (dragging === null || t === null || !canDrop(dragging, t)) {
          setTarget(null);
          return;
        }
        e.preventDefault();
        e.dataTransfer.dropEffect = "move";
        setTarget(t);
        hoverOpen.over(closedAt(e.target));
      },
      onDrop: (e: DragEvent) => {
        e.preventDefault();
        const t = targetAt(e.target);
        if (dragging !== null && t !== null && canDrop(dragging, t)) drop(dragging, t);
        end();
      },
      onDragLeave: (e: DragEvent) => {
        if (!e.currentTarget.contains(e.relatedTarget as globalThis.Node)) setTarget(null);
      },
    },
  };
}

export type TreeDrag<D> = ReturnType<typeof useTreeDrag<D>>;
