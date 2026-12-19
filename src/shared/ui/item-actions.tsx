import { ContextMenu } from "@base-ui/react/context-menu";
import { Copy, Download, Pencil, Trash2, type LucideIcon } from "lucide-react";
import type { BaseUIEvent } from "@base-ui/react/types";
import { useCallback, useRef, useState, type MouseEvent, type ReactNode } from "react";
import { cn } from "@game-tools/ui/cn";
import { bloomRef } from "@game-tools/ui/flair";
import { IconButton } from "@game-tools/ui/icon-button";
import { ContextMenuItem, ContextMenuSeparator } from "@game-tools/ui/menu-item";
import { bloomCls } from "@game-tools/ui/motion";
import { popoverCls } from "@game-tools/ui/popover";

/* One item of a sidebar list (a note, a scene, a character, a thread…) is acted on in the same two places in every
   tool: icons on its row while hovered, and its right-click menu. Both are drawn from one `ItemActs`, in the same
   order, with the same icons; the menu lists only what the hover icons don't (duplicate), and doesn't open when
   that leaves nothing. What acts on the list as a whole (new, import) is a
   + in the list's title; what acts on the open thing is in the top bar (ToolPage). */

/** One action: its name (the tooltip, the menu row) and what it does. */
export type Act = { label: string; run: () => void };

/** What can be done to one item. Leave out what the item can't do. */
export type ItemActs = {
  /** The tool's own way of opening it (the timeline's "read as a page"): first, with its own icon. */
  open?: Act & { icon: LucideIcon; on?: boolean };
  /** Rename it in place, or open its settings where the name is edited (the timeline's Inspector). */
  rename?: Act;
  /** Only in the menu: rows are narrow. */
  duplicate?: Act;
  download?: Act;
  /** Asks first (the list's ConfirmDialog), or says how to undo it. */
  remove?: Act;
  /** The row doesn't show these as hover icons (a Notes folder offers a new note there instead), so the menu lists
   *  them all. */
  noHover?: boolean;
};

/** The item's rows in its right-click menu: what its hover icons don't offer. */
function menuRows(acts: ItemActs | null): [LucideIcon, Act, boolean?][] {
  if (!acts) return [];
  const rows: [LucideIcon, Act | undefined, boolean?][] = acts.noHover
    ? [
        [acts.open?.icon ?? Pencil, acts.open],
        [Pencil, acts.rename],
        [Copy, acts.duplicate],
        [Download, acts.download],
        [Trash2, acts.remove, true],
      ]
    : [[Copy, acts.duplicate]];
  return rows.filter((r): r is [LucideIcon, Act, boolean?] => !!r[1]);
}

/** The row's icons, for MenuItem's `actions` (it hides them until the row is hovered). */
export function ItemHover({ acts }: { acts: ItemActs }) {
  const { open, rename, download, remove } = acts;
  const icon = (i: LucideIcon, a: Act, danger?: boolean, pressed?: boolean) => (
    <IconButton
      icon={i}
      size="sm"
      tooltipSide="right"
      label={a.label}
      tone={danger ? "danger" : undefined}
      pressed={pressed}
      onClick={a.run}
    />
  );
  return (
    <>
      {open && icon(open.icon, open, false, open.on)}
      {rename && icon(Pencil, rename)}
      {download && icon(Download, download)}
      {remove && icon(Trash2, remove, true)}
    </>
  );
}

/** The item's rows in its right-click menu (only what its hover icons don't offer), with a rule after them when the
 *  list's own rows (`then`) follow. */
export function ItemMenu({ acts, then }: { acts: ItemActs | null; then?: ReactNode }) {
  const shown = menuRows(acts);
  return (
    <>
      {shown.map(([icon, a, danger]) => (
        <ContextMenuItem
          key={a.label}
          icon={icon}
          label={danger ? `${a.label}…` : a.label}
          danger={danger}
          onClick={a.run}
        />
      ))}
      {shown.length > 0 && then && <ContextMenuSeparator />}
      {then}
    </>
  );
}

/** A list that has a right-click menu: the div around the rows, and the menu (`menu`, for the row that was
 *  right-clicked: the div's `onContextMenu` finds it, or `useRowMenu` hears it from the row). The rest goes on the
 *  div (drop targets, classes). */
export function ListMenu({
  menu,
  children,
  className,
  ...div
}: { menu: ReactNode; children: ReactNode } & Omit<ContextMenu.Trigger.Props, "render">) {
  return (
    <ContextMenu.Root>
      <ContextMenu.Trigger render={<div />} className={cn("min-h-full pb-4", className)} {...div}>
        {children}
      </ContextMenu.Trigger>
      <ContextMenu.Portal>
        <ContextMenu.Positioner className="z-50">
          <ContextMenu.Popup className={cn(popoverCls, "min-w-48 p-1.5", bloomCls)}>
            <div className="contents" ref={bloomRef}>
              {menu}
            </div>
          </ContextMenu.Popup>
        </ContextMenu.Positioner>
      </ContextMenu.Portal>
    </ContextMenu.Root>
  );
}

/** The right-click menu of a list: each row reports what it is (`row(hit)` for its `onContextMenu`), the list's
 *  `onContextMenu` (on ListMenu) then opens the menu for it, or for the empty space (null). `opens` decides whether
 *  there's a menu at all; without one the browser's own shows. `opens` must not change. */
export function useHitMenu<T>(opens: (hit: T | null) => boolean) {
  const hit = useRef<T | null>(null);
  const [menuFor, setMenuFor] = useState<T | null>(null);
  const row = useCallback(
    (v: T) => () => {
      hit.current = v;
    },
    [],
  );
  const onContextMenu = useCallback(
    (e: BaseUIEvent<MouseEvent<HTMLDivElement>>) => {
      if (opens(hit.current)) setMenuFor(hit.current);
      else e.preventBaseUIHandler();
      hit.current = null;
    },
    [opens],
  );
  return { menuFor, row, onContextMenu };
}

const offersMore = (acts: ItemActs | null) => menuRows(acts).length > 0;

/** The right-click menu of a list whose rows are MenuItems (`row(acts)`). It doesn't open when the row's hover icons
 *  already offer everything, nor on the empty space between rows: there's nothing to offer. */
export const useRowMenu = () => useHitMenu<ItemActs>(offersMore);
