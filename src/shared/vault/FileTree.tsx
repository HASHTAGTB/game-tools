import { FilePlus, FolderPlus } from "lucide-react";
import { fileName, isUnder, parentOf } from "@/shared/lib/paths";
import { undoNote } from "@/shared/lib/modes";
import type { Ask } from "@game-tools/ui/confirm";
import { ContextMenuItem as Item } from "@game-tools/ui/menu-item";
import { IconButton } from "@game-tools/ui/icon-button";
import { MotionList } from "@game-tools/ui/motion-list";
import { ItemHover, ItemMenu, type ItemActs } from "@/shared/ui/item-actions";
import {
  TreeItem,
  TreeKids,
  TreeList,
  TreeNote,
  useTree,
  useTreeDrag,
  type TreeDrag,
} from "@/shared/ui/tree";
import { useVault } from "./context";
import { baseName, type Node, type VaultStore } from "./store";

/** The row (or the empty space: the vault itself) an event happened on. */
function nodeAt(target: EventTarget | null): Node | null {
  const el = (target as HTMLElement | null)?.closest<HTMLElement>("[data-path]");
  if (!el) return null;
  const path = el.dataset.path!;
  return { path, name: fileName(path), kind: el.dataset.kind as Node["kind"] };
}
/** Where something dropped on `n` goes: into the folder, or next to the note; `root` for the empty space. */
const dropDirOf = (n: Node | null, root: string) =>
  !n ? root : n.kind === "directory" ? n.path : parentOf(n.path);

/** The vault's folders and notes, like Obsidian's file explorer (shared/ui/tree.tsx). Folders are listed when first
 *  opened; a closed one still shows the way to the open note. Hover a row or right-click it for its actions, drag rows
 *  onto folders to move them. */
export function FileTree() {
  const useStore = useVault();
  const { root: rootDir, noun } = useStore.config;
  const Noun = useStore.Noun;
  // what this draws, picked one by one: the rows pick their own, so typing in the editor redraws none of it
  const root = useStore((s) => s.tree[rootDir]);
  const ready = useStore((s) => s.ready);
  const busy = useStore((s) => s.busy);
  const { move, toggle } = useStore.getState();
  const drag = useTreeDrag<string>({
    targetAt: (el) => dropDirOf(nodeAt(el), rootDir),
    canDrop: (d, dir) => dir !== parentOf(d) && !isUnder(dir, d),
    // hovering a closed folder for a moment opens it, so you can drop deeper
    closedAt: (el) => {
      const n = nodeAt(el);
      return n?.kind === "directory" && !useStore.getState().expanded.has(n.path) ? n.path : null;
    },
    open: toggle,
    drop: (d, dir) => void move(d, dir),
  });

  if (!ready) return null;
  return (
    <TreeList
      label={`${Noun}s`}
      noun={noun}
      loading={!root}
      empty={!root?.length}
      busy={busy}
      drag={drag}
      rootDrop={drag.target === rootDir}
      menu={(hit) => <TreeMenu menuFor={hit as Node | null} />}
    >
      <MotionList>
        {root?.map((n) => (
          <Row key={n.path} node={n} depth={0} drag={drag} />
        ))}
      </MotionList>
    </TreeList>
  );
}

/** What can be done to a note or a folder: on its row while hovered (a folder's row offers a new note instead) and in
 *  its right-click menu. */
function nodeActs(useStore: VaultStore, node: Node, ask: (a: Ask) => void): ItemActs {
  const { setRenaming, duplicate } = useStore.getState();
  const remove = () => ask(deleteAsk(useStore, node));
  if (node.kind === "directory")
    return {
      rename: { label: "Rename folder", run: () => setRenaming(node.path) },
      remove: { label: "Delete folder", run: remove },
      noHover: true,
    };
  return {
    rename: { label: "Rename", run: () => setRenaming(node.path) },
    duplicate: { label: "Duplicate", run: () => void duplicate(node.path) },
    remove: { label: "Delete", run: remove },
  };
}

/** The right-click menu: the note's or folder's actions its hover icons don't offer, then new notes and folders there
 *  (or in the vault: null). A folder's hover icon is the new note in it, so its menu leaves that out. */
function TreeMenu({ menuFor }: { menuFor: Node | null }) {
  const useStore = useVault();
  const { ask } = useTree();
  const { root: rootDir, noun } = useStore.config;
  const { create, createFolder } = useStore.getState();
  const here = !menuFor
    ? rootDir
    : menuFor.kind === "directory"
      ? menuFor.path
      : parentOf(menuFor.path);
  const inHere = here !== rootDir ? ` in ${fileName(here)}` : "";
  return (
    <ItemMenu
      acts={menuFor && nodeActs(useStore, menuFor, ask)}
      then={
        <>
          {menuFor?.kind !== "directory" && (
            <Item icon={FilePlus} label={`New ${noun}${inHere}`} onClick={() => create(here)} />
          )}
          <Item
            icon={FolderPlus}
            label={`New folder${inHere}`}
            onClick={() => createFolder(here)}
          />
        </>
      }
    />
  );
}

type RowProps = {
  node: Node;
  depth: number;
  drag: TreeDrag<string>;
  /** Its folder is closed (or out of sight): it folds away unless it's the open note or on the way to it. Left out
   *  at the top level. */
  closed?: boolean;
  ref?: React.Ref<HTMLLIElement>;
};

/** What a row picks from the store: one by one, so it redraws only when its own change. */
function useNodeState(node: Node) {
  const useStore = useVault();
  const isDir = node.kind === "directory";
  return {
    isOpen: useStore((s) => s.expanded.has(node.path)),
    active: useStore((s) => s.path === node.path),
    children: useStore((s) => s.tree[node.path]),
    renaming: useStore((s) => s.renaming === node.path),
    /** the open note is directly in this folder */
    holdsOpen: useStore((s) => isDir && !!s.path && parentOf(s.path) === node.path),
    /** the open note is somewhere in this folder: it stays in sight while the folder is closed */
    holdsActive: useStore((s) => isDir && !!s.path && isUnder(s.path, node.path)),
  };
}

function Row({ node, depth, drag, closed, ref }: RowProps) {
  const useStore = useVault();
  const { toggle, open, setRenaming } = useStore.getState();
  const isDir = node.kind === "directory";
  const { isOpen, active, renaming, holdsActive } = useNodeState(node);
  // in a closed folder, the open note and the folders on the way to it stay
  const shut = closed === undefined ? undefined : closed && !(active || holdsActive);
  const target = isDir && drag.target === node.path;

  return (
    <TreeItem
      ref={ref}
      shut={shut}
      expanded={isDir ? isOpen : undefined}
      selected={active}
      line={{
        depth,
        label: isDir ? node.name : baseName(node.path),
        title: node.path,
        group: isDir ? { open: isOpen, onToggle: () => void toggle(node.path) } : undefined,
        active,
        markerId: `${useStore.config.noun}-marker`,
        drop: target,
        faded: drag.dragging !== null && isUnder(node.path, drag.dragging),
        drag: { id: node.path, onStart: () => drag.start(node.path), onEnd: drag.end },
        onOpen: () => void open(node.path),
        onRename: isDir ? undefined : () => setRenaming(node.path),
        renaming: renaming ? renameField(useStore, node) : null,
        hover: <RowHover node={node} />,
        hit: node,
        "data-path": node.path,
        "data-kind": node.kind,
      }}
      kids={
        isDir && (
          <FolderKids
            node={node}
            depth={depth}
            drag={drag}
            closed={closed}
            shut={!!shut}
            drop={target}
          />
        )
      }
    />
  );
}

/** An open folder's rows, on their rule; also while it's closed but holds the open note (only the way to it shows). */
function FolderKids({
  node,
  depth,
  drag,
  closed,
  shut,
  drop,
}: Omit<RowProps, "ref"> & { shut: boolean; drop: boolean }) {
  const { isOpen, children, holdsOpen, holdsActive } = useNodeState(node);
  return (
    <TreeKids
      show={(isOpen && !shut) || holdsActive}
      depth={depth + 1}
      drop={drop}
      holdsOpen={holdsOpen}
    >
      <Kids items={children} depth={depth + 1} drag={drag} closed={!isOpen || !!closed} />
    </TreeKids>
  );
}

/** A note's or folder's name as a field. */
function renameField(useStore: VaultStore, node: Node) {
  const { rename, setRenaming } = useStore.getState();
  return {
    value: baseName(node.path),
    label: node.kind === "directory" ? "Folder name" : "Name",
    onCommit: (v: string) => void rename(node.path, v),
    onCancel: () => setRenaming(null),
  };
}

/** On a hovered row: a new note in a folder; the note's own actions (nodeActs) for a note. */
function RowHover({ node }: { node: Node }) {
  const useStore = useVault();
  const { ask } = useTree();
  if (node.kind !== "directory") return <ItemHover acts={nodeActs(useStore, node, ask)} />;
  return (
    <IconButton
      icon={FilePlus}
      size="sm"
      label={`New ${useStore.config.noun} here`}
      tooltipSide="right"
      onClick={() => useStore.getState().create(node.path)}
    />
  );
}

/** An open folder's rows ("…" while it's being listed). */
function Kids({
  items,
  depth,
  drag,
  closed,
}: Omit<RowProps, "node" | "ref" | "closed"> & { items: Node[] | undefined; closed: boolean }) {
  if (items === undefined)
    return (
      <TreeNote depth={depth} shut={closed}>
        …
      </TreeNote>
    );
  if (!items.length)
    return (
      <TreeNote depth={depth} shut={closed} italic>
        empty
      </TreeNote>
    );
  return (
    <MotionList>
      {items.map((c) => (
        <Row key={c.path} node={c} depth={depth} drag={drag} closed={closed} />
      ))}
    </MotionList>
  );
}

/** "Are you sure?" for a note or a folder. `name`: what the file is called (its file name if not given); `what`: what
 *  breaks when it's gone. */
export function deleteAsk(
  useStore: VaultStore,
  node: Node,
  { name, what = "Links to it will stop working." }: { name?: string; what?: string } = {},
): Ask {
  const { loc, remove, removeFolder } = useStore.getState();
  const isDir = node.kind === "directory";
  return {
    title: isDir ? `Delete the folder "${node.name}"?` : `Delete "${name ?? baseName(node.path)}"?`,
    message: `${isDir ? "Everything inside it goes too, images and other files included." : what} ${undoNote(loc)}`,
    run: () => void (isDir ? removeFolder : remove)(node.path),
  };
}
