import type { CSSProperties, ReactNode } from "react";
import { ChevronRight } from "lucide-react";
import { cn } from "./cn";
import { Fold } from "./collapsible";
import { m, spring } from "./motion";
import { MotionFollow, MotionItem } from "./motion-list";

/** A row's icon buttons (Notes tree, scene list): hidden until the row (`group/row`) is hovered or focused (always
 *  shown on touch). */
export const hoverOnly =
  "opacity-0 focus-visible:opacity-100 group-hover/row:opacity-100 [@media(hover:none)]:opacity-100";

/** The slot a row's icon buttons sit in: no width until the row is hovered or focused (always there on touch), so
 *  the name only gets cut short while the buttons are showing. */
export const hoverSlot =
  "relative flex max-w-0 overflow-hidden group-hover/row:max-w-none group-hover/row:overflow-visible group-focus-within/row:max-w-none group-focus-within/row:overflow-visible [@media(hover:none)]:max-w-none [@media(hover:none)]:overflow-visible";

/** `hoverSlot` and `hoverOnly` in one, for buttons passed in from outside (menu rows, a closable group's title).
 *  A popup opened from one keeps them showing. */
const hoverActions = cn(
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
  /** Its group is closed: the row folds away (rows that matter, like the active one, are passed `false`). Leave it
   *  out in groups that can't close. */
  shut?: boolean;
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

/** A row of the menu. In a MotionList it drops in, crumples away and slides to its place like any list item. */
export function MenuItem({ color, showIdle, layoutId, actions, shut, ref, ...button }: ItemProps) {
  const { active } = button;
  const row = (
    <>
      {(active || showIdle) && (
        <MenuMarker color={color} layoutId={active ? layoutId : undefined} idle={!active} />
      )}
      <ItemButton {...button} />
      {actions && <span className={hoverActions}>{actions}</span>}
    </>
  );
  const cls = "group/row relative flex items-center";
  if (shut === undefined)
    return (
      <MotionItem ref={ref} className={cls}>
        {row}
      </MotionItem>
    );
  return (
    <MotionItem ref={ref} className="relative">
      <Fold open={!shut} className={cls}>
        {row}
      </Fold>
    </MotionItem>
  );
}

/** A titled group of menu items (a sidebar block). `actions` sit next to the title and are always visible. It slides
 *  along when a list above it grows or shrinks. With `onToggle` it opens and closes like a Notes folder: the title
 *  gets a chevron and is the button, and the rows fold away by their `shut` (the group decides which ones stay).
 *  Its `actions` then show on hover, like a Notes folder's. */
export function MenuGroup({
  title,
  hint,
  actions,
  open = true,
  onToggle,
  children,
  className,
}: {
  title?: ReactNode;
  hint?: ReactNode;
  actions?: ReactNode;
  open?: boolean;
  onToggle?: () => void;
  children: ReactNode;
  className?: string;
}) {
  const folds = onToggle !== undefined;
  const titleCls = "min-w-0 flex-1 truncate font-sans text-base text-taupe";
  return (
    <MotionFollow className={className}>
      {(title || actions) && (
        <m.div
          className={cn("flex min-h-7 items-center gap-2", folds ? "group/row" : "mb-1.5")}
          // closed, its title sits right on the next one, like closed folders in Notes
          initial={false}
          animate={folds && { marginBottom: open ? 6 : 0 }}
          transition={spring.smooth}
        >
          {onToggle ? (
            <button
              onClick={onToggle}
              aria-expanded={open}
              className={cn(
                titleCls,
                "-ml-[18px] flex items-center gap-1 text-left transition-colors hover:text-paper",
              )}
            >
              <ChevronRight
                className={cn(
                  "h-3.5 w-3.5 shrink-0 transition-transform duration-200",
                  open && "rotate-90",
                )}
                strokeWidth={2.5}
              />
              <span className="truncate">{title}</span>
            </button>
          ) : (
            <span className={titleCls}>{title}</span>
          )}
          {hint && open && <span className="font-talk text-xs text-taupe/80">{hint}</span>}
          {actions && (
            <span className={cn("-my-0.5 -mr-1.5 flex", folds && hoverActions)}>{actions}</span>
          )}
        </m.div>
      )}
      {children}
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
