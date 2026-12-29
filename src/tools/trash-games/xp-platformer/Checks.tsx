import { useState } from "react";
import { CircleCheck, TriangleAlert } from "lucide-react";
import { Button } from "@game-tools/ui/button";
import { cn } from "@game-tools/ui/cn";
import { Popover, PopoverTitle } from "@game-tools/ui/popover";
import { ProblemRow } from "@game-tools/ui/problems";
import { useTrash } from "../state";
import type { Problem } from "./game";
import { useBoard } from "./view";

/** How many problems the level has; opens the list. A click on one shows what it's about. */
export function ChecksButton({ problems }: { problems: Problem[] }) {
  const [open, setOpen] = useState(false);
  const errors = problems.some((p) => p.level === "error");
  const Icon = problems.length ? TriangleAlert : CircleCheck;
  const go = (p: Problem) => {
    useTrash.getState().stop();
    useTrash.getState().select(p.ids);
    if (p.x !== null) useBoard.getState().goTo(p.x);
    setOpen(false);
  };
  return (
    <Popover
      open={open}
      onOpenChange={setOpen}
      side="bottom"
      align="end"
      className="w-[26rem] p-0"
      trigger={
        <Button
          size="sm"
          variant="quiet"
          className={cn(errors ? "text-coral" : problems.length && "text-butter")}
        >
          <Icon className="h-4 w-4" />
          {problems.length ? `${problems.length} to check` : "No problems"}
        </Button>
      }
    >
      <PopoverTitle className="mb-0 border-b border-ink-line px-4 pb-2.5 pt-3">Checks</PopoverTitle>
      <ul className="max-h-[60vh] overflow-y-auto px-2 py-1.5">
        {problems.map((p) => (
          <ProblemRow
            key={`${p.message}${p.ids.join(" ")}`}
            level={p.level}
            onGo={p.x === null ? undefined : () => go(p)}
          >
            {p.message}
          </ProblemRow>
        ))}
        {!problems.length && (
          <li className="px-2 py-2 font-talk text-sm text-taupe">
            Everything can be reached, and the game runs it.
          </li>
        )}
      </ul>
    </Popover>
  );
}
