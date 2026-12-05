import { ContextMenu } from "@base-ui/react/context-menu";
import { bloomRef } from "@game-tools/ui/flair";
import { bloomCls, AnimatePresence, m, spring } from "@game-tools/ui/motion";
import { ChevronRight, Copy, FilePlus, Pencil, Trash2 } from "lucide-react";
import { useMemo, useState, type DragEvent, type MouseEvent } from "react";
import { useShallow } from "zustand/shallow";
import { fileName } from "@/shared/lib/paths";
import { cn } from "@game-tools/ui/cn";
import { ContextMenuItem as Item, ContextMenuSeparator } from "@game-tools/ui/menu-item";
import { MenuMarker } from "@game-tools/ui/menu";
import { popoverCls } from "@game-tools/ui/popover";
import { MotionItem, MotionList } from "@game-tools/ui/motion-list";
import { DeleteDialog } from "@/shared/vault/FileTree";
import {
  DropRing,
  GroupRule,
  InlineRename,
  RowActions,
  useHoverOpen,
} from "@/shared/vault/tree-parts";
import { GAME_DIR } from "@/shared/lib/places";
import { readInfo } from "../lib/header";
import {
  createScene,
  duplicateScene,
  groupScenes,
  moveScene,
  retitleScene,
  useChapters,
  useSceneIndex,
  useScenes,
  type SceneRow as Row,
} from "../state";

/** The chapter group a drag event is over. */
const groupAt = (target: EventTarget | null) =>
  (target as HTMLElement | null)?.closest<HTMLElement>("[data-group]")?.dataset.group ?? null;

/** The scenes as one flat list, grouped by their timeline chapter (in the timeline's order); scenes without one go
 *  under "No chapter", dev/ files without one under "dev". Right-click or hover for the actions; drag a scene onto
 *  another group to put it in that chapter (onto "dev": into the dev/ folder). */
export function SceneList() {
  const ready = useScenes((s) => s.ready);
  const { groups, open, chapters } = useSceneGroups();
  const [menuFor, setMenuFor] = useState<Row | null>(null);
  const [deleting, setDeleting] = useState<Row | null>(null);
  const [closed, toggle] = useClosed();
  const drag = useSceneDrag(groups, closed, toggle);

  if (!ready) return null;
  return (
    <>
      <ContextMenu.Root>
        <ContextMenu.Trigger
          render={<div />}
          className="min-h-full pb-4"
          onContextMenu={(e: MouseEvent) => setMenuFor(rowAt(e.target))}
          onDragOver={drag.onDragOver}
          onDrop={drag.onDrop}
          onDragLeave={(e) => {
            if (!e.currentTarget.contains(e.relatedTarget as globalThis.Node))
              drag.setDropGroup(null);
          }}
        >
          {!groups ? (
            <p className="px-6 font-talk text-sm text-taupe">Loading…</p>
          ) : !groups.length ? (
            <p className="px-6 font-talk text-sm text-taupe">
              No scenes yet. Right-click for a new one.
            </p>
          ) : (
            <ul aria-label="Scenes" className="relative">
              {groups.map((g) => (
                <SceneGroup
                  key={g.id}
                  g={g}
                  shut={closed.has(g.id)}
                  onToggle={() => toggle(g.id)}
                  open={open}
                  sorted={!!chapters}
                  drag={drag}
                  onDelete={setDeleting}
                />
              ))}
            </ul>
          )}
        </ContextMenu.Trigger>
        <SceneMenu menuFor={menuFor} onDelete={setDeleting} />
      </ContextMenu.Root>
      <DeleteDialog
        node={deleting && { path: deleting.path, name: fileName(deleting.path), kind: "file" }}
        name={deleting?.title}
        what="Jumps to its labels will stop working."
        onClose={() => setDeleting(null)}
      />
    </>
  );
}

/** The scene list's groups, the open scene from its live text, so a new title shows while typing (only its header:
 *  not on every keystroke). */
function useSceneGroups() {
  const files = useSceneIndex((i) => i.files);
  const chapters = useChapters((c) => c.list);
  const open = useScenes((s) => s.path);
  const openInfo = useScenes(useShallow((s) => (s.path ? readInfo(s.text) : null)));
  const groups = useMemo(() => {
    if (!files) return null;
    return groupScenes(
      Object.keys(files),
      (p) => (p === open && openInfo ? openInfo : files[p]?.info),
      chapters,
    );
  }, [files, chapters, open, openInfo]);
  return { groups, open, chapters };
}

type Groups = ReturnType<typeof useSceneGroups>["groups"];
type Group = NonNullable<Groups>[number];

/** The groups folded shut, and folding one. */
function useClosed() {
  const [closed, setClosed] = useState<Set<string>>(new Set());
  const toggle = (id: string) =>
    setClosed((s) => {
      const n = new Set(s);
      if (!n.delete(id)) n.add(id);
      return n;
    });
  return [closed, toggle] as const;
}

const rowAt = (target: EventTarget | null): Row | null => {
  const el = (target as HTMLElement | null)?.closest<HTMLElement>("[data-path]");
  return el ? { path: el.dataset.path!, title: el.dataset.title! } : null;
};

/** Dragging a scene onto another group: the scene dragged, the group it's over (a closed one opens after a moment). */
function useSceneDrag(groups: Groups, closed: Set<string>, toggle: (id: string) => void) {
  const [dragging, setDragging] = useState<{ path: string; group: string } | null>(null);
  const [dropGroup, setDropGroup] = useState<string | null>(null);
  const hoverOpen = useHoverOpen(toggle);
  const startDrag = (path: string, group: string) => setDragging({ path, group });
  const endDrag = () => {
    setDragging(null);
    setDropGroup(null);
    hoverOpen.reset();
  };
  const onDragOver = (e: DragEvent) => {
    const g = groupAt(e.target);
    if (!dragging || !g || g === dragging.group) {
      setDropGroup(null);
      return;
    }
    e.preventDefault();
    e.dataTransfer.dropEffect = "move";
    setDropGroup(g);
    // hovering a closed group for a moment opens it
    hoverOpen.over(closed.has(g) ? g : null);
  };
  const onDrop = (e: DragEvent) => {
    e.preventDefault();
    const g = groupAt(e.target);
    const target = g !== dragging?.group ? groups?.find((x) => x.id === g)?.target : undefined;
    if (dragging && target) void moveScene(dragging.path, target);
    endDrag();
  };
  return { dragging, dropGroup, setDropGroup, startDrag, endDrag, onDragOver, onDrop };
}

function draggingOf(dragging: { path: string } | null, path: string) {
  if (!dragging) return null;
  return dragging.path === path ? "self" : "other";
}

/** A chapter's heading (folds it) and its scenes. */
function SceneGroup({
  g,
  shut,
  onToggle,
  open,
  sorted,
  drag,
  onDelete,
}: {
  g: Group;
  shut: boolean;
  onToggle: () => void;
  open: string | null;
  sorted: boolean;
  drag: ReturnType<typeof useSceneDrag>;
  onDelete: (r: Row) => void;
}) {
  const drop = drag.dropGroup === g.id;
  return (
    <li data-group={g.id}>
      <button
        onClick={onToggle}
        className="relative flex h-7 w-full items-center gap-1 pl-3 pr-2 text-left font-sans text-base text-bone transition-colors hover:text-paper"
      >
        {drop && <DropRing />}
        <ChevronRight
          className={cn(
            "h-3.5 w-3.5 shrink-0 text-taupe transition-transform duration-200",
            !shut && "rotate-90",
          )}
          strokeWidth={2.5}
        />
        <span className={cn("relative truncate", !g.target.chapter && "italic text-taupe")}>
          {g.name}
        </span>
      </button>
      <AnimatePresence initial={false}>
        {!shut && (
          <m.ul
            key="rows"
            className="relative overflow-hidden"
            transition={spring.smooth}
            initial={{ height: 0, opacity: 0 }}
            animate={{ height: "auto", opacity: 1 }}
            exit={{ height: 0, opacity: 0 }}
          >
            <GroupRule
              drop={drop}
              holdsOpen={g.rows.some((r) => r.path === open)}
              style={{ left: 18 }}
            />
            {/* a new scene drops in, a deleted one crumples, one moved to another chapter does both
                  (not when the timeline's chapters arrive and sort them all for the first time) */}
            <MotionList reset={sorted}>
              {g.rows.map((r) => (
                <SceneRow
                  key={r.path}
                  row={r}
                  active={r.path === open}
                  onDelete={onDelete}
                  dragging={draggingOf(drag.dragging, r.path)}
                  onDragStart={() => drag.startDrag(r.path, g.id)}
                  onDragEnd={drag.endDrag}
                />
              ))}
            </MotionList>
          </m.ul>
        )}
      </AnimatePresence>
    </li>
  );
}

/** Right-click: on a scene its actions, anywhere a new scene. */
function SceneMenu({ menuFor, onDelete }: { menuFor: Row | null; onDelete: (r: Row) => void }) {
  const { setRenaming } = useScenes.getState();
  return (
    <ContextMenu.Portal>
      <ContextMenu.Positioner className="z-50">
        <ContextMenu.Popup className={cn(popoverCls, "min-w-48 p-1.5", bloomCls)}>
          <div className="contents" ref={bloomRef}>
            {menuFor && (
              <>
                <Item icon={Pencil} label="Rename" onClick={() => setRenaming(menuFor.path)} />
                <Item icon={Copy} label="Duplicate" onClick={() => duplicateScene(menuFor.path)} />
                <Item icon={Trash2} label="Delete…" danger onClick={() => onDelete(menuFor)} />
                <ContextMenuSeparator />
              </>
            )}
            <Item icon={FilePlus} label="New scene" onClick={createScene} />
          </div>
        </ContextMenu.Popup>
      </ContextMenu.Positioner>
    </ContextMenu.Portal>
  );
}

type RowProps = {
  row: Row;
  active: boolean;
  onDelete: (r: Row) => void;
  ref?: React.Ref<HTMLLIElement>;
  dragging: "self" | "other" | null;
  onDragStart: () => void;
  onDragEnd: () => void;
};

function SceneRow({ row, active, onDelete, dragging, onDragStart, onDragEnd, ref }: RowProps) {
  const renaming = useScenes((s) => s.renaming === row.path);
  const { open, setRenaming } = useScenes.getState();
  return (
    <MotionItem ref={ref} aria-current={active || undefined}>
      <div
        data-path={row.path}
        data-title={row.title}
        className={cn(
          "group/row relative flex h-7 items-center pr-2",
          dragging === "self" && "opacity-40",
        )}
      >
        {/* the signature moment: the marker slides along the rule to the scene that was just opened */}
        {active && <MenuMarker layoutId="scene-marker" className="z-10" style={{ left: 17 }} />}
        {renaming ? (
          // the scene's `## title:` line; the file keeps its name
          <InlineRename
            value={row.title}
            label="Title"
            className="font-talk"
            style={{ paddingLeft: 30 }}
            onCommit={(v) => (v !== row.title ? retitleScene(row.path, v) : setRenaming(null))}
            onCancel={() => setRenaming(null)}
          />
        ) : (
          <button
            draggable
            onDragStart={(e) => {
              e.dataTransfer.effectAllowed = "move";
              e.dataTransfer.setData("text/plain", row.path);
              onDragStart();
            }}
            onDragEnd={onDragEnd}
            onClick={() => open(row.path)}
            onDoubleClick={() => setRenaming(row.path)}
            title={row.path.slice(GAME_DIR.length + 1)}
            className={cn(
              "relative flex h-full min-w-0 flex-1 items-center pl-[30px] text-left font-talk text-base transition-colors",
              active ? "text-paper" : "text-bone/75 hover:text-paper",
            )}
          >
            <span className="truncate">{row.title}</span>
          </button>
        )}
        {!renaming && !dragging && (
          <RowActions onRename={() => setRenaming(row.path)} onDelete={() => onDelete(row)} />
        )}
      </div>
    </MotionItem>
  );
}
