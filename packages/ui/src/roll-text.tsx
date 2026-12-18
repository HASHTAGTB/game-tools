import { cn } from "./cn";
import { AnimatePresence, m, spring } from "./motion";

/** Roll, for text that changes in place (the save state, the date a search is at): the old text rolls up and out, the
 *  new rolls in from below. */
export function RollText({ text, className }: { text: string; className?: string }) {
  return (
    <span className={cn("relative inline-grid overflow-hidden align-bottom", className)}>
      <AnimatePresence mode="popLayout" initial={false}>
        <m.span
          key={text}
          className="inline-block whitespace-nowrap"
          initial={{ y: "100%", opacity: 0 }}
          animate={{ y: 0, opacity: 1 }}
          exit={{
            y: "-100%",
            opacity: 0,
            transition: { duration: 0.14, ease: "easeIn" },
          }}
          transition={spring.bouncy}
        >
          {text}
        </m.span>
      </AnimatePresence>
    </span>
  );
}
