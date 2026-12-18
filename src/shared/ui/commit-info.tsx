import { useEffect, useEffectEvent, useState } from "react";
import { authorColors } from "@/shared/lib/authors";
import { UNKNOWN_COLOR } from "@/shared/lib/colors";
import type { Commit } from "@/shared/lib/history";
import { cn } from "@game-tools/ui/cn";
import { MenuMarker } from "@game-tools/ui/menu";

/** How commits are told apart wherever they're listed (the History popup, File history): the author's colour and a
 *  short "when". */

/** Each author's badge colour: the colour of the character they write. */
export function useAuthorColors() {
  const [colorOf, setColorOf] = useState<(author: string) => string>(() => () => UNKNOWN_COLOR);
  const read = useEffectEvent(() => {
    authorColors().then(
      (f) => setColorOf(() => f),
      () => {},
    );
  });
  useEffect(() => read(), []);
  return colorOf;
}

/** "just now", "5 min ago", "3 d ago", "12 Nov". */
export function when(ms: number) {
  const s = (Date.now() - ms) / 1000;
  if (s < 60) return "just now";
  if (s < 3600) return `${Math.floor(s / 60)} min ago`;
  if (s < 86_400) return `${Math.floor(s / 3600)} h ago`;
  if (s < 7 * 86_400) return `${Math.floor(s / 86_400)} d ago`;
  return new Date(ms).toLocaleDateString(undefined, {
    day: "numeric",
    month: "short",
    year: new Date(ms).getFullYear() === new Date().getFullYear() ? undefined : "numeric",
  });
}

/** A commit in a list (the History popup, a file's history): its message, author dot, author and when; the picked one
 *  has the menu's sliding marker (`marker`: its layout id, one per list). `note`: a line under it instead of the
 *  author (a warning). */
export function CommitRow({
  c,
  color,
  active,
  marker,
  note,
  onPick,
}: {
  c: Commit;
  color: string;
  active: boolean;
  marker: string;
  note?: string;
  onPick: (oid: string) => void;
}) {
  return (
    <li className="relative">
      {active && <MenuMarker layoutId={marker} />}
      <button
        type="button"
        aria-current={active || undefined}
        onClick={() => onPick(c.oid)}
        title={new Date(c.time).toLocaleString()}
        className={cn(
          "ml-1.5 flex w-[calc(100%-0.375rem)] flex-col gap-0.5 rounded-md px-2.5 py-1.5 text-left transition-colors hover:bg-paper/5",
          active ? "text-paper" : "text-bone",
        )}
      >
        <span className="truncate">{c.message || "(no message)"}</span>
        {note ? (
          <span className="text-xs text-butter">{note}</span>
        ) : (
          <span className="flex min-w-0 items-center gap-1.5 text-xs text-taupe">
            <span
              aria-hidden
              className="h-2 w-2 shrink-0 rounded-full"
              style={{ background: color }}
            />
            <span className="truncate">{c.author}</span>
            <span className="shrink-0">· {when(c.time)}</span>
          </span>
        )}
      </button>
    </li>
  );
}
