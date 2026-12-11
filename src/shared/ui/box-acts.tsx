import type { ReactNode } from "react";
import "./boxes.css";

/** A box's hover buttons: one row in the margin right of the box (.bx-acts), shown while the box is hovered or has
 *  focus. Clicking one doesn't take the focus out of the box's text. */
export function BoxActs({ children }: { children: ReactNode }) {
  return (
    <div className="bx-acts" onMouseDown={(e) => e.preventDefault()}>
      {children}
    </div>
  );
}
