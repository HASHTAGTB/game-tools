import {
  createContext,
  useContext,
  useId,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
  type CSSProperties,
  type ReactNode,
} from "react";
import { cn } from "./cn";
import { Fold, FoldChevron } from "./collapsible";
import { InlineRename } from "./field";
import { m, spring } from "./motion";
import { MotionFollow, MotionItem } from "./motion-list";

/** A row's icon buttons: hidden until the row (`group/row`) is hovered or focused (always
 *  shown on touch). */
export const hoverOnly =
  "opacity-0 focus-visible:opacity-100 group-hover/row:opacity-100 [@media(hover:none)]:opacity-100";

/** The slot a row's icon buttons sit in: no width until the row is hovered or focused (always there on touch), so
 *  the name only gets cut short while the buttons are showing. */
export const hoverSlot =
  "relative flex max-w-0 overflow-hidden group-hover/row:max-w-none group-hover/row:overflow-visible group-focus-within/row:max-w-none group-focus-within/row:overflow-visible [@media(hover:none)]:max-w-none [@media(hover:none)]:overflow-visible";

/** `hoverSlot` and `hoverOnly` in one, for buttons passed in from outside (menu rows, a closable group's title, a
 *  tree row's ItemHover). A popup opened from one keeps them showing. */
export const hoverActions = cn(
  hoverSlot,
  "opacity-0 transition-opacity group-hover/row:opacity-100 has-focus-visible:opacity-100 has-[[data-popup-open]]:max-w-none has-[[data-popup-open]]:overflow-visible has-[[data-popup-open]]:opacity-100 [@media(hover:none)]:opacity-100",
);

/* Lists laid out like the game's main menu: items beside a thin vertical rule, and a short bar on the rule marks the
   selected one. Every sidebar list and every result list in a popup uses this, so "selected" looks the same everywhere. */

/** The thin rule. Put the items (MenuItem, or rows with a MenuMarker) inside. */
export function MenuRule({ className, children, ...p }: React.ComponentProps<"ul">) {
  return (
    <ul className={cn("relative border-l-2 border-bone/40", className)} {...p}>
      {children}
    </ul>
  );
}

/** The bar on the rule. Give it a `layoutId` to make it slide from item to item (only one item is selected at a time).
 *  `idle` shows it small and faint, for items that carry a color but aren't selected. */
export function MenuMarker({
  color = "var(--color-caramel)",
  layoutId,
  idle,
  className,
  style,
}: {
  color?: string;
  layoutId?: string;
  idle?: boolean;
  className?: string;
  style?: CSSProperties;
}) {
  const cls = cn(
    "pointer-events-none absolute inset-y-1.5 left-[-3px] w-1 rounded-full",
    className,
  );
  if (layoutId)
    return (
      <m.span
        layoutId={layoutId}
        aria-hidden
        transition={spring.bouncy}
        className={cls}
        style={style}
        initial={false}
        animate={{ backgroundColor: color }}
      />
    );
  return (
    <span
      aria-hidden
      className={cn(
        cls,
        "transition-[opacity,scale] duration-200 ease-out",
        idle && "scale-y-50 opacity-40",
      )}
      style={{ background: color, ...style }}
    />
  );
}

/* ---------------------------------------------------------------- folding sections

   A list's sections (MenuGroups with a `foldKey`) open and close like Notes folders, but only while the list has more
   than one: a lone section always stays open. No tool decides that itself; the list (MenuFolds) counts them. */

/** Which of a list's sections are open, and switching one. Where that's kept is the tool's (the timeline's view
 *  state, or this browser's storage). */
export type Folds = { isOpen: (key: string) => boolean; toggle: (key: string) => void };

const FoldScope = createContext<{
  folds: Folds;
  many: boolean;
  register: (id: string) => () => void;
} | null>(null);

/** Around a list whose sections fold: it counts them (those with a `foldKey`) and lets them fold while there are two
 *  or more. Until they're counted they fold, so a list of one doesn't animate shut on its first frame. */
export function MenuFolds({ folds, children }: { folds: Folds; children: ReactNode }) {
  const ids = useRef(new Set<string>());
  const [count, setCount] = useState<number | null>(null);
  const register = useMemo(
    () => (id: string) => {
      ids.current.add(id);
      setCount(ids.current.size);
      return () => {
        ids.current.delete(id);
        setCount(ids.current.size);
      };
    },
    [],
  );
  const many = count === null || count > 1;
  const scope = useMemo(() => ({ folds, many, register }), [folds, many, register]);
  return <FoldScope value={scope}>{children}</FoldScope>;
}

/** A section's fold: whether it folds at all (its list has more than one), whether it's open, and switching it. */
export function useGroupFold(foldKey: string | undefined) {
  const scope = useContext(FoldScope);
  const folds = !!(scope && foldKey && scope.many);
  return {
    folds,
    open: !folds || scope.folds.isOpen(foldKey),
    toggle: () => {
      if (folds) scope.folds.toggle(foldKey);
    },
  };
}

/** Counts a section in its list (MenuFolds) while it's there. */
function useCounted(foldKey: string | undefined) {
  const register = useContext(FoldScope)?.register;
  const id = useId();
  useLayoutEffect(() => (foldKey && register ? register(id) : undefined), [foldKey, register, id]);
}

/** What a row learns from its MenuGroup: the group folds, and is shut now. */
const GroupState = createContext<{ folds: boolean; open: boolean } | null>(null);

type ItemProps = {
  label: ReactNode;
  /** Dimmed second line (a date, a path). */
  sub?: ReactNode;
  active: boolean;
  /** The marker's color. Default caramel. */
  color?: string;
  /** Show the marker small and faint while not active (items that carry a color). */
  showIdle?: boolean;
  /** Slide the marker between items of this list. */
  layoutId?: string;
  /** Another item is focused: dim this one more. */
  faded?: boolean;
  /** Open for editing elsewhere (the Inspector): a caramel underline, separate from `active`. */
  editing?: boolean;
  /** `aria-pressed` for toggles (filters), `aria-current` otherwise. */
  toggle?: boolean;
  size?: "lg" | "base";
  onClick: () => void;
  /** Icon buttons on the right; they show on hover. */
  actions?: ReactNode;
  /** Right-click on the row (a list's menu learns which row it's for). */
  onContextMenu?: () => void;
  /** Stays in sight while its group is closed. Default: while active or being edited. */
  keep?: boolean;
  /** Renaming it: its name turns into a field, in the same place. */
  rename?: {
    value: string;
    label: string;
    onCommit: (v: string) => void;
    onCancel: () => void;
  } | null;
  title?: string;
  /** Passed on to the row, for a MotionList. */
  ref?: React.Ref<HTMLLIElement>;
};

/** The row's text colour: the active one bright, another focused item dims the rest. */
function itemTone(active: boolean, faded: boolean | undefined) {
  if (active) return "text-paper";
  return faded ? "text-taupe/70 hover:text-paper" : "text-bone/75 hover:text-paper";
}

type ButtonProps = Pick<
  ItemProps,
  "label" | "sub" | "active" | "faded" | "editing" | "toggle" | "size" | "onClick" | "title"
>;

/** The clickable part of a menu row: label, optional sub line, state styling. */
function ItemButton({
  label,
  sub,
  active,
  faded,
  editing,
  toggle,
  size = "lg",
  onClick,
  title,
}: ButtonProps) {
  return (
    <button
      onClick={onClick}
      title={title}
      aria-pressed={toggle ? active : undefined}
      aria-current={!toggle && active ? true : undefined}
      className={cn(
        "block min-w-0 flex-1 py-1 pl-4 text-left font-sans decoration-2 underline-offset-[6px] transition-colors",
        size === "lg" ? "text-lg" : "text-base",
        itemTone(active, faded),
        editing && "underline decoration-caramel",
      )}
    >
      <span className="block truncate">{label}</span>
      {sub && <span className="block truncate font-talk text-xs text-taupe">{sub}</span>}
    </button>
  );
}

/** A row's name as a field, where the name was: the button's pl-4 less the field's own px-1, its height. */
const ItemRename = ({
  rename,
  size,
}: {
  rename: NonNullable<ItemProps["rename"]>;
  size: ItemProps["size"];
}) => (
  <InlineRename
    {...rename}
    className={cn("font-sans", size === "base" ? "text-base" : "text-lg")}
    style={{ paddingLeft: 12, height: size === "base" ? 32 : 36 }}
  />
);

/** A row of the menu. In a MotionList it drops in, crumples away and slides to its place like any list item. In a
 *  group that folds, it folds away while the group is closed, unless it's one to `keep`. */
export function MenuItem({
  color,
  showIdle,
  layoutId,
  actions,
  onContextMenu,
  keep,
  rename,
  ref,
  ...button
}: ItemProps) {
  const { active, editing } = button;
  const group = useContext(GroupState);
  const row = (
    <>
      {(active || showIdle) && (
        <MenuMarker color={color} layoutId={active ? layoutId : undefined} idle={!active} />
      )}
      {rename ? <ItemRename rename={rename} size={button.size} /> : <ItemButton {...button} />}
      {actions && !rename && <span className={hoverActions}>{actions}</span>}
    </>
  );
  const cls = "group/row relative flex items-center";
  if (!group?.folds)
    return (
      <MotionItem ref={ref} className={cls} onContextMenu={onContextMenu}>
        {row}
      </MotionItem>
    );
  const shown = group.open || (keep ?? (active || !!editing));
  return (
    <MotionItem ref={ref} className="relative" onContextMenu={onContextMenu}>
      <Fold open={shown} className={cls}>
        {row}
      </Fold>
    </MotionItem>
  );
}

/** A titled group of menu items (a sidebar block). `actions` sit next to the title and show while it's hovered. It
 *  slides along when a list above it grows or shrinks. With a `foldKey`, inside a MenuFolds list of more than one, it
 *  opens and closes like a Notes folder: the title gets a chevron and is the button, and the rows fold away (those it
 *  keeps stay). */
export function MenuGroup({
  title,
  hint,
  actions,
  foldKey,
  children,
  className,
}: {
  title?: ReactNode;
  hint?: ReactNode;
  actions?: ReactNode;
  foldKey?: string;
  children: ReactNode;
  className?: string;
}) {
  useCounted(foldKey);
  const { folds, open, toggle } = useGroupFold(foldKey);
  const state = useMemo(() => ({ folds, open }), [folds, open]);
  const titleCls = "min-w-0 flex-1 truncate font-sans text-base text-taupe";
  return (
    <MotionFollow className={className}>
      {(title || actions) && (
        <m.div
          className={cn("group/row flex min-h-7 items-center gap-2", !folds && "mb-1.5")}
          // closed, its title sits right on the next one, like closed folders in Notes
          initial={false}
          animate={folds && { marginBottom: open ? 6 : 0 }}
          transition={spring.smooth}
        >
          {folds ? (
            <button
              onClick={toggle}
              aria-expanded={open}
              className={cn(
                titleCls,
                "-ml-[18px] flex items-center gap-1 text-left transition-colors hover:text-paper",
              )}
            >
              <FoldChevron open={open} />
              <span className="truncate">{title}</span>
            </button>
          ) : (
            <span className={titleCls}>{title}</span>
          )}
          {hint && open && <span className="font-talk text-xs text-taupe/80">{hint}</span>}
          {actions && <span className={cn("-my-0.5 -mr-1.5 flex", hoverActions)}>{actions}</span>}
        </m.div>
      )}
      <GroupState value={state}>{children}</GroupState>
      {/* closed, the gap to the next group shrinks with the fold (this margin collapses into the group's own) */}
      {folds && (
        <m.div
          aria-hidden
          initial={false}
          animate={{ marginBottom: open ? 0 : -28 }}
          transition={spring.smooth}
        />
      )}
    </MotionFollow>
  );
}
