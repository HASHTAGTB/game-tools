import { Collapsible } from "@base-ui/react/collapsible";
import { ChevronRight } from "lucide-react";
import type { ReactNode } from "react";
import { cn } from "./cn";
import { AnimatePresence, fade, m, spring } from "./motion";

/** Collapsible.Panel whose height springs open and closed.
    Base UI can't see Motion's height animation and would hide the panel at once on close, so it stays
    mounted, collapses to 0 and is made `inert` instead (no focus, hidden from screen readers).
    Put padding on `className`: it goes on an inner div so the outer one can reach a true 0. */
export function CollapsiblePanel({
  className,
  children,
}: {
  className?: string;
  children: ReactNode;
}) {
  return (
    <Collapsible.Panel
      keepMounted
      render={(props, { open }) => (
        <m.div
          {...(props as object)}
          hidden={false}
          inert={!open}
          className={cn(props.className, "overflow-hidden")}
          initial={false}
          {...foldTo(open)}
        />
      )}
    >
      <div className={className}>{children}</div>
    </Collapsible.Panel>
  );
}

/** How something folds open and shut: its height springs, it fades. */
const foldTo = (open: boolean) => ({
  animate: open ? { height: "auto", opacity: 1 } : { height: 0, opacity: 0 },
  transition: { ...spring.smooth, opacity: open ? fade.in : fade.out },
});

/** Something that folds away and back without a Base UI trigger (a menu row of a closed section, its Add field). It
 *  stays mounted (shut: height 0, `inert`). It clips only top and bottom, so a menu marker on the rule left of it
 *  still shows. That clip doesn't hold margins in, and its own padding stays when shut: put space on a box inside. */
export function Fold({
  open,
  className,
  children,
}: {
  open: boolean;
  className?: string;
  children: ReactNode;
}) {
  return (
    <m.div
      inert={!open}
      className={cn("overflow-y-clip", className)}
      initial={false}
      {...foldTo(open)}
    >
      {children}
    </m.div>
  );
}

/** A group's rows that come and go as a whole (an open folder's), folding like `Fold`: mounted while `show`, they
 *  unfold in and fold out. Rows of a closed group that still show (the open file) need it kept shown, each folding
 *  away by itself in a `Fold`. Like `Fold`, it clips only top and bottom. */
export function FoldList({
  show,
  className,
  children,
  ...ul
}: { show: boolean; className?: string; children: ReactNode } & Omit<
  React.ComponentProps<"ul">,
  "ref" | keyof React.DOMAttributes<HTMLUListElement>
>) {
  return (
    <AnimatePresence initial={false}>
      {show && (
        <m.ul
          key="rows"
          {...ul}
          className={cn("overflow-y-clip", className)}
          initial={{ height: 0, opacity: 0 }}
          {...foldTo(true)}
          exit={{ height: 0, opacity: 0, transition: foldTo(false).transition }}
        >
          {children}
        </m.ul>
      )}
    </AnimatePresence>
  );
}

/** The chevron of something that opens and closes (a folder, a sidebar section): right when closed, down when open. */
export const FoldChevron = ({ open, className }: { open: boolean; className?: string }) => (
  <ChevronRight
    aria-hidden
    className={cn(
      "h-3.5 w-3.5 shrink-0 transition-transform duration-200",
      open && "rotate-90",
      className,
    )}
    strokeWidth={2.5}
  />
);
