import { ChevronLeft, ChevronRight, FileText, Folder } from "lucide-react";
import { useEffect, useState } from "react";
import { cn } from "@game-tools/ui/cn";
import { Popover } from "@game-tools/ui/popover";
import { BarTitle } from "@/shared/ui/tool-page";
import { menuButtonCls } from "@game-tools/ui/menu-item";
import { useVault } from "./context";
import { fileName, parentOf } from "@/shared/lib/paths";
import { baseName, type Node } from "./store";

/* The vault tools' top-bar title: the open file's path, like an address bar. Each folder opens a menu of what's in
   it. Finding a file is the finder's (Ctrl+K, the pill in the bar's middle: finder.ts). */

/** The path. `rootLabel` names the tool's root folder (default: the vault's name); `title` is shown for the open
 *  file instead of its file name. */
export function PathTitle({ rootLabel, title }: { rootLabel?: string; title?: string }) {
  const useStore = useVault();
  const { root, noun } = useStore.config;
  const loc = useStore((s) => s.loc);
  const ready = useStore((s) => s.ready);
  const path = useStore((s) => s.path);
  const inner = path ? (root ? path.slice(root.length + 1) : path) : "";
  const parts = inner ? inner.split("/").slice(0, -1) : [];
  const dirs = parts.map((_, i) => [root, ...parts.slice(0, i + 1)].filter(Boolean).join("/"));

  return (
    <div className="flex h-full min-w-0 items-center">
      <div className="flex min-w-0 shrink items-center overflow-hidden">
        <FolderMenu dir={root} label={rootLabel ?? loc?.name ?? "Vault"} disabled={!ready} />
        {dirs.map((d, i) => (
          <span key={d} className="flex min-w-0 items-center">
            <span aria-hidden className="px-1 font-talk text-sm text-taupe/60">
              /
            </span>
            <FolderMenu dir={d} label={parts[i]} disabled={!ready} />
          </span>
        ))}
        {path && (
          <span aria-hidden className="px-1 font-talk text-sm text-taupe/60">
            /
          </span>
        )}
      </div>
      <BarTitle placeholder={`No ${noun} open`}>{path && (title || baseName(path))}</BarTitle>
    </div>
  );
}

/** A folder in the path. Its menu lists what's inside; folders in it open in place, notes open in the editor. */
function FolderMenu({ dir, label, disabled }: { dir: string; label: string; disabled?: boolean }) {
  const [open, setOpen] = useState(false);
  const [at, setAt] = useState(dir);
  const [items, setItems] = useState<Node[] | null>(null);
  const useStore = useVault();
  const current = useStore((s) => s.path);

  useEffect(() => {
    if (!open) return;
    let live = true;
    setItems(useStore.getState().tree[at] ?? null);
    useStore
      .getState()
      .listFolder(at)
      .then(
        (n) => live && setItems(n),
        () => live && setItems([]),
      );
    return () => {
      live = false;
    };
  }, [open, at, useStore]);

  const change = (v: boolean) => {
    setOpen(v);
    if (v) setAt(dir);
  };
  const name = (p: string) => fileName(p) || label;

  return (
    <Popover
      open={open}
      onOpenChange={change}
      align="start"
      className="w-72 p-1.5"
      trigger={
        <button
          disabled={disabled}
          title={dir || "The vault"}
          className={cn(
            "min-w-0 shrink truncate rounded-md px-1 font-talk text-sm text-taupe transition-colors hover:text-paper disabled:pointer-events-none",
            open && "text-paper",
          )}
        >
          {label}
        </button>
      }
    >
      {at !== dir && (
        <button
          onClick={() => setAt(parentOf(at))}
          className="mb-1 flex h-8 w-full items-center gap-1.5 rounded-md border-b border-ink-line/60 px-2 text-left text-sm text-taupe hover:text-paper"
        >
          <ChevronLeft className="h-3.5 w-3.5 shrink-0" strokeWidth={2.5} />
          <span className="truncate">{name(at)}</span>
        </button>
      )}
      <ul className="max-h-[60vh] overflow-y-auto">
        {items === null && <li className="px-2 py-1.5 text-sm text-taupe">…</li>}
        {items?.length === 0 && <li className="px-2 py-1.5 text-sm italic text-taupe">empty</li>}
        {items?.map((n) => (
          <li key={n.path}>
            <button
              onClick={() => {
                if (n.kind === "directory") return setAt(n.path);
                setOpen(false);
                void useStore.getState().open(n.path);
              }}
              className={cn(
                menuButtonCls,
                n.path === current
                  ? "text-paper"
                  : n.kind === "directory"
                    ? "text-bone"
                    : "text-bone/75 hover:text-paper",
              )}
            >
              {n.kind === "directory" ? (
                <Folder className="h-3.5 w-3.5 shrink-0 text-taupe" />
              ) : (
                <FileText
                  className={cn(
                    "h-3.5 w-3.5 shrink-0",
                    n.path === current ? "text-caramel" : "text-taupe",
                  )}
                />
              )}
              <span
                className={cn(
                  "truncate",
                  n.kind === "directory" ? "font-sans text-base" : "text-base",
                )}
              >
                {n.kind === "directory" ? n.name : baseName(n.path)}
              </span>
              {n.kind === "directory" && (
                <ChevronRight
                  className="ml-auto h-3.5 w-3.5 shrink-0 text-taupe"
                  strokeWidth={2.5}
                />
              )}
            </button>
          </li>
        ))}
      </ul>
    </Popover>
  );
}
