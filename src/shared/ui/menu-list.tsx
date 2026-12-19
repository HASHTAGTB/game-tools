import { createContext, useContext, useMemo, useState, type ReactNode } from "react";
import { SquarePlus } from "lucide-react";
import { cn } from "@game-tools/ui/cn";
import { useAskDialog, type Ask } from "@game-tools/ui/confirm";
import { AddLine } from "@game-tools/ui/field";
import { IconButton } from "@game-tools/ui/icon-button";
import {
  MenuFolds,
  MenuGroup,
  MenuItem,
  MenuRule,
  useGroupFold,
  type Folds,
} from "@game-tools/ui/menu";
import { MotionFollow, MotionList } from "@game-tools/ui/motion-list";
import { ItemHover, ItemMenu, ListMenu, useRowMenu, type ItemActs } from "./item-actions";
import { useStoredFolds } from "./folds";

/* A sidebar of menu lists (the Timeline's, the Prompt Builder's): titled sections like the game's menu, a vertical
   rule with text links. The tree's counterpart is tree.tsx (Notes, Scenes). Both:
   - fold their groups (sections here) only while there are two or more, kept where the tool says (`folds`);
   - keep the rows that matter in sight in a closed group (here: the active one, the one being edited);
   - put a row's actions on it while hovered and in its right-click menu (item-actions.tsx), and ask before deleting;
   - put the list's own actions (+, import) in the group's title, shown while it's hovered. */

const ListCtx = createContext<{
  row: (acts: ItemActs) => () => void;
  ask: (a: Ask) => void;
} | null>(null);

/** For rows of a MenuList: `ask` opens its "are you sure?" dialog. */
export const useMenuList = () => useContext(ListCtx)!;

/** The sidebar: its sections (MenuSection), the right-click menu of their rows, the delete dialog. `name` keeps which
 *  sections are closed in this browser, unless the tool keeps that itself (`folds`). */
export function MenuList({
  name,
  folds,
  className,
  children,
}: {
  name: string;
  folds?: Folds;
  className?: string;
  children: ReactNode;
}) {
  const menu = useRowMenu();
  const { ask, dialog } = useAskDialog();
  const own = useStoredFolds(`menu-list:${name}`);
  const { row } = menu;
  const ctx = useMemo(() => ({ row, ask }), [row, ask]);
  return (
    <ListCtx value={ctx}>
      <MenuFolds folds={folds ?? own}>
        <ListMenu
          className={cn("space-y-7 px-6 pb-0", className)}
          onContextMenu={menu.onContextMenu}
          menu={<ItemMenu acts={menu.menuFor} />}
        >
          {children}
        </ListMenu>
      </MenuFolds>
      {dialog}
    </ListCtx>
  );
}

/** The + in a section's title: a name field folds in under the rows (`onAdd`), or it just does it (`run`). */
type Add = { label: string; disabled?: boolean } & (
  | { onAdd: (name: string) => void }
  | { run: () => void }
);

/** One section: its title (+ first, then the section's own `actions`), its rows on the rule (`lead` before the moving
 *  ones), and the name field its + opens. `foldKey`: what its open state is kept under. `reset`: see MotionList. */
export function MenuSection({
  title,
  foldKey,
  hint,
  actions,
  add,
  lead,
  reset,
  children,
}: {
  title: ReactNode;
  foldKey: string;
  hint?: ReactNode;
  actions?: ReactNode;
  add?: Add;
  lead?: ReactNode;
  reset?: string | number | boolean | null;
  children: ReactNode;
}) {
  const fold = useGroupFold(foldKey);
  const [adding, setAdding] = useState(false);
  const plus = add && (
    <IconButton
      icon={SquarePlus}
      size="sm"
      tooltipSide="right"
      label={add.label}
      disabled={add.disabled}
      onClick={() => {
        if ("run" in add) return add.run();
        if (!fold.open) fold.toggle();
        setAdding(true);
      }}
    />
  );
  return (
    <MenuGroup
      title={title}
      hint={hint}
      foldKey={foldKey}
      actions={
        (plus || actions) && (
          <>
            {plus}
            {actions}
          </>
        )
      }
    >
      <MenuRule>
        {lead}
        <MotionList reset={reset}>{children}</MotionList>
      </MenuRule>
      {add && "onAdd" in add && (
        <MotionFollow>
          <AddLine
            open={adding && fold.open}
            placeholder={add.label}
            onAdd={(n) => {
              setAdding(false);
              add.onAdd(n);
            }}
            onClose={() => setAdding(false)}
          />
        </MotionFollow>
      )}
    </MenuGroup>
  );
}

/** A row of a MenuSection with its actions (`acts`): their icons while hovered, the rest in its right-click menu. */
export function MenuRow({
  acts,
  ...item
}: Omit<React.ComponentProps<typeof MenuItem>, "actions" | "onContextMenu"> & {
  acts?: ItemActs;
}) {
  const { row } = useMenuList();
  return (
    <MenuItem
      {...item}
      actions={acts && <ItemHover acts={acts} />}
      onContextMenu={acts && row(acts)}
    />
  );
}
