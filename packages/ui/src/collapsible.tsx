import { Collapsible } from "@base-ui/react/collapsible";
import type { ReactNode } from "react";
import { cn } from "./cn";
import { fade, m, spring } from "./motion";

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
