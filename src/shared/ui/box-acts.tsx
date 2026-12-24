import type { ReactNode, Ref } from "react";
import "./boxes.css";

/** A box's hover buttons: one row in the margin right of the box (.bx-acts), shown while the box is hovered or has
 *  focus. Clicking one doesn't take the focus out of the box's text. */
export function BoxActs({ children, ref }: { children: ReactNode; ref?: Ref<HTMLDivElement> }) {
  return (
    <div ref={ref} className="bx-acts" onMouseDown={(e) => e.preventDefault()}>
      {children}
    </div>
  );
}
