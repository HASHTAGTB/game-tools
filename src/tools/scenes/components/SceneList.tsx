import { FilePlus } from "lucide-react";
import { useMemo } from "react";
import { useShallow } from "zustand/shallow";
import { fileName } from "@/shared/lib/paths";
import { IconButton } from "@game-tools/ui/icon-button";
import { ContextMenuItem as Item } from "@game-tools/ui/menu-item";
import { MotionList } from "@game-tools/ui/motion-list";
import { deleteAsk } from "@/shared/vault/FileTree";
import { useStoredFolds } from "@/shared/ui/folds";
import { ItemHover, ItemMenu, type ItemActs } from "@/shared/ui/item-actions";
import {
  TreeItem,
  TreeKids,
  TreeList,
  useTree,
  useTreeDrag,
  type TreeDrag,
} from "@/shared/ui/tree";
import { GAME_DIR } from "@/shared/lib/places";
import type { Ask } from "@game-tools/ui/confirm";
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

type Group = NonNullable<ReturnType<typeof useSceneGroups>["groups"]>[number];
/** What a right-click is on: a scene, a chapter's heading, or the empty space (null). */
type Hit = { row: Row; group: Group } | { group: Group };
type Dragged = { path: string; group: string };

/** The scenes as one flat list, grouped by their timeline chapter (in the timeline's order); scenes without one go
 *  under "No chapter", dev/ files without one under "dev". A tree (shared/ui/tree.tsx): the chapters close like
 *  Notes folders while there are two or more (kept in this browser), a closed one still shows the open scene. Right-
 *  click or hover for the actions; drag a scene onto another group to put it in that chapter (onto "dev": into the
 *  dev/ folder). */
export function SceneList() {
  const ready = useScenes((s) => s.ready);
  const busy = useScenes((s) => s.busy);
  const { groups, open, chapters } = useSceneGroups();
  const folds = useStoredFolds("scene-list");
  const many = (groups?.length ?? 0) > 1;
  const isOpen = (id: string) => !many || folds.isOpen(id);
  const drag = useTreeDrag<Dragged>({
    targetAt: groupAt,
    canDrop: (d, g) => g !== d.group,
    // hovering a closed group for a moment opens it
    closedAt: (el) => {
      const g = groupAt(el);
      return g && !isOpen(g) ? g : null;
    },
    open: folds.toggle,
    drop: (d, g) => {
      const target = groups?.find((x) => x.id === g)?.target;
      if (target) void moveScene(d.path, target);
    },
  });

  if (!ready) return null;
  return (
    <TreeList
      label="Scenes"
      noun="scene"
      loading={!groups}
      empty={!groups?.length}
      busy={busy}
      drag={drag}
      menu={(hit) => <SceneMenu hit={hit as Hit | null} />}
    >
      {/* a chapter that gets its first scene drops in, one that loses its last crumples (not when the timeline's
          chapters arrive and sort them all for the first time) */}
      <MotionList reset={!!chapters}>
        {groups?.map((g) => (
          <SceneGroup
            key={g.id}
            g={g}
            open={isOpen(g.id)}
            onToggle={many ? () => folds.toggle(g.id) : undefined}
            openPath={open}
            sorted={!!chapters}
            drag={drag}
          />
        ))}
      </MotionList>
    </TreeList>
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

/** "New scene" for a group: in that chapter, or in dev/; "No chapter" is where new scenes go anyway. */
const newIn = (g: Group) =>
  g.target.chapter ? `New scene in ${g.name}` : g.id === ":dev" ? "New scene in dev" : "New scene";

/** The right-click menu: a scene's actions its hover icons don't offer, then a new scene in its group (a chapter's
 *  heading: in that chapter; the empty space: without one). */
function SceneMenu({ hit }: { hit: Hit | null }) {
  const { ask } = useTree();
  return (
    <ItemMenu
      acts={hit && "row" in hit ? sceneActs(hit.row, ask) : null}
      then={
        <Item
          icon={FilePlus}
          label={hit ? newIn(hit.group) : "New scene"}
          onClick={() => void createScene(hit?.group.target)}
        />
      }
    />
  );
}

/** A chapter's heading (folds it, takes dropped scenes, makes a new scene in it) and its scenes. */
function SceneGroup({
  g,
  open,
  onToggle,
  openPath,
  sorted,
  drag,
  ref,
}: {
  g: Group;
  open: boolean;
  onToggle?: () => void;
  openPath: string | null;
  sorted: boolean;
  drag: TreeDrag<Dragged>;
  ref?: React.Ref<HTMLLIElement>;
}) {
  const drop = drag.target === g.id;
  const holdsOpen = g.rows.some((r) => r.path === openPath);
  return (
    <TreeItem
      ref={ref}
      data-group={g.id}
      expanded={onToggle ? open : undefined}
      line={{
        depth: 0,
        label: g.name,
        group: { open, onToggle, muted: !g.target.chapter },
        drop,
        hover: (
          <IconButton
            icon={FilePlus}
            size="sm"
            label={newIn(g)}
            tooltipSide="right"
            onClick={() => void createScene(g.target)}
          />
        ),
        hit: { group: g } satisfies Hit,
      }}
      kids={
        <TreeKids show={open || holdsOpen} depth={1} drop={drop} holdsOpen={holdsOpen}>
          {/* a new scene drops in, a deleted one crumples, one moved to another chapter does both */}
          <MotionList reset={sorted}>
            {g.rows.map((r) => (
              <SceneRow
                key={r.path}
                row={r}
                group={g}
                active={r.path === openPath}
                closed={!open}
                drag={drag}
              />
            ))}
          </MotionList>
        </TreeKids>
      }
    />
  );
}

/** What can be done to a scene: on its row while hovered; duplicate in its right-click menu. */
const sceneActs = (row: Row, ask: (a: Ask) => void): ItemActs => ({
  rename: {
    label: "Rename",
    run: () => useScenes.getState().setRenaming(row.path),
  },
  duplicate: { label: "Duplicate", run: () => void duplicateScene(row.path) },
  remove: {
    label: "Delete",
    run: () =>
      ask(
        deleteAsk(
          useScenes,
          { path: row.path, name: fileName(row.path), kind: "file" },
          { name: row.title, what: "Jumps to its labels will stop working." },
        ),
      ),
  },
});

function SceneRow({
  row,
  group,
  active,
  closed,
  drag,
  ref,
}: {
  row: Row;
  group: Group;
  active: boolean;
  closed: boolean;
  drag: TreeDrag<Dragged>;
  ref?: React.Ref<HTMLLIElement>;
}) {
  const { ask } = useTree();
  const renaming = useScenes((s) => s.renaming === row.path);
  const { open, setRenaming } = useScenes.getState();
  return (
    <TreeItem
      ref={ref}
      shut={closed && !active}
      selected={active}
      line={{
        depth: 1,
        label: row.title,
        title: row.path.slice(GAME_DIR.length + 1),
        active,
        markerId: "scene-marker",
        faded: drag.dragging?.path === row.path,
        drag: {
          id: row.path,
          onStart: () => drag.start({ path: row.path, group: group.id }),
          onEnd: drag.end,
        },
        onOpen: () => void open(row.path),
        onRename: () => setRenaming(row.path),
        // the scene's `## title:` line; the file keeps its name
        renaming: renaming
          ? {
              value: row.title,
              label: "Title",
              onCommit: (v) => (v !== row.title ? retitleScene(row.path, v) : setRenaming(null)),
              onCancel: () => setRenaming(null),
            }
          : null,
        hover: <ItemHover acts={sceneActs(row, ask)} />,
        hit: { row, group } satisfies Hit,
        "data-path": row.path,
      }}
    />
  );
}
