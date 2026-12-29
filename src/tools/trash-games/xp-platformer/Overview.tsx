import { useEffect, useRef, useState } from "react";
import { Plus } from "lucide-react";
import { cn } from "@game-tools/ui/cn";
import { Fold } from "@game-tools/ui/collapsible";
import { MotionFollow, MotionItem, MotionList } from "@game-tools/ui/motion-list";
import { Tooltip } from "@game-tools/ui/tooltip";
import { usePick } from "@/shared/lib/usePick";
import { useTrash } from "../state";
import { addLevel } from "./actions";
import { gridOf, useGameCode, type GameVersion } from "./game";
import { numberOf, versionOf } from "./level";

/** Every version in the order of the story, and under them the levels of the open one, if it can have several. A line
 *  joins the versions that use the same levels; it's dashed under one that has only some of them from the version
 *  before. The same for its levels: filled is one of its own, a dashed outline one it has from another version. */

/** One level of a version: `source` is the level it uses, its own or the one it has it from. */
type Slot = { id: string; source: string; boss: string };
type Column = {
  version: GameVersion;
  slots: Slot[];
  /** Which of its levels are the ones of the version before. */
  same: "none" | "some" | "all";
};

function columnsOf(versions: GameVersion[], grid: ReturnType<typeof gridOf>) {
  let before = new Set<string>();
  return versions.map((version): Column => {
    const slots: Slot[] = [];
    for (let id; grid[(id = `${version.name}/${slots.length + 1}`)];)
      slots.push({ id, source: grid[id].quellen[0], boss: grid[id].boss });
    const shared = slots.filter((s) => before.has(s.source)).length;
    before = new Set(slots.map((s) => s.source));
    return {
      version,
      slots,
      same: !shared ? "none" : shared < slots.length ? "some" : "all",
    };
  });
}

export function Overview() {
  const { files, openId } = usePick(useTrash, "files", "openId");
  const { versionen, bosse } = useGameCode((s) => s.catalog)!;
  /** The level the pointer is on (its source): all that use it are lit too. */
  const [over, setOver] = useState<string | null>(null);
  const columns = columnsOf(versionen, gridOf(files));
  const openVersion = versionOf(openId ?? "");
  const now = columns.find((c) => c.version.name === openVersion);
  const lit = new Set([now?.slots.find((s) => s.id === openId)?.source, over]);

  const pick = (id: string) => {
    // the open one again: the level itself, in the right column
    if (openId === id) useTrash.getState().select(["end"]);
    else useTrash.getState().open(id);
  };
  /** "kopfueber", and which of its levels if it has several. */
  const nameOf = (id: string) => {
    const from = columns.find((c) => c.version.name === versionOf(id));
    return from && from.slots.length > 1 ? `${versionOf(id)} ${numberOf(id)}` : versionOf(id);
  };

  // while the row folds away it keeps the levels it had
  const several = now?.version.kann.includes("mehrere_level") ? now : undefined;
  const last = useRef(several);
  useEffect(() => {
    if (several) last.current = several;
  });
  const shown = several ?? last.current;

  return (
    <div className="border-b border-ink-line/60" onPointerLeave={() => setOver(null)}>
      <Row open={openVersion} className="pt-1.5">
        {columns.map(({ version, slots, same }) => (
          <VersionName
            key={version.name}
            version={version}
            same={same}
            open={version.name === openVersion}
            lit={slots.some((s) => lit.has(s.source))}
            onOver={() => setOver(slots[0]?.source ?? null)}
            onClick={() => pick(`${version.name}/1`)}
          />
        ))}
      </Row>
      <Fold open={!!several}>
        {shown && (
          <Row open={openId} className="gap-1.5">
            <MotionList reset={shown.version.name}>
              {shown.slots.map((slot) => (
                <LevelTile
                  key={slot.id}
                  slot={slot}
                  boss={bosse.find((b) => b.name === slot.boss)?.titel ?? slot.boss}
                  from={slot.source === slot.id ? null : nameOf(slot.source)}
                  open={slot.id === openId}
                  lit={lit.has(slot.source)}
                  onOver={() => setOver(slot.source)}
                  onClick={() => pick(slot.id)}
                />
              ))}
            </MotionList>
            <Add version={shown.version} />
          </Row>
        )}
      </Fold>
    </div>
  );
}

/** A row that scrolls when there's more in it than fits, the open one always in sight. */
function Row({
  open,
  className,
  children,
}: {
  open: string | null;
  className?: string;
  children: React.ReactNode;
}) {
  const box = useRef<HTMLDivElement>(null);
  useEffect(() => {
    const el = box.current!;
    const show = () => {
      const it = el.querySelector('[aria-current="true"]');
      if (!it) return;
      const b = el.getBoundingClientRect(),
        i = it.getBoundingClientRect();
      // with some of what's next to it, to see that it goes on there
      const left = i.left - 80 - b.left,
        right = i.right + 80 - b.right;
      if (left < 0) el.scrollLeft += left;
      else if (right > 0) el.scrollLeft += right;
    };
    // at once, and whenever a side column opens or shuts
    const seen = new ResizeObserver(show);
    seen.observe(el);
    return () => seen.disconnect();
  }, [open]);
  return (
    <div
      ref={box}
      className={cn("relative flex overflow-x-auto overflow-y-hidden px-6 pb-3", className)}
    >
      {children}
    </div>
  );
}

/** A version's short name. Its piece of the line goes on from the version before it, unless none of its levels do. */
function VersionName({
  version,
  same,
  open,
  lit,
  onOver,
  onClick,
}: {
  version: GameVersion;
  same: Column["same"];
  open: boolean;
  lit: boolean;
  onOver: () => void;
  onClick: () => void;
}) {
  return (
    <Tooltip label={version.titel}>
      <button
        type="button"
        aria-current={open}
        onPointerEnter={onOver}
        onFocus={onOver}
        onClick={onClick}
        className={cn(
          "h-9 shrink-0 border-b-2 px-1.5 font-talk text-sm whitespace-nowrap transition-colors hover:text-paper @min-[100rem]:px-2 @min-[100rem]:text-base",
          same === "none" && "not-first:ml-2 @min-[100rem]:not-first:ml-2.5",
          same === "some" && "border-dashed",
          lit ? "border-caramel" : "border-taupe/70",
          open ? "font-extrabold text-paper" : version.versuch ? "text-taupe" : "text-bone",
        )}
      >
        {version.name}
      </button>
    </Tooltip>
  );
}

const ownCls = (open: boolean) =>
  cn("border-transparent", open ? "bg-caramel text-ink" : "bg-ink-3 text-paper hover:bg-ink-line");
/** The same as another version's: only an outline. */
const sharedCls = (open: boolean, lit: boolean) =>
  cn(
    "border-dashed text-paper",
    open ? "border-caramel" : lit ? "border-caramel/50" : "border-ink-line",
    !open && "hover:border-bone",
  );

/** A level of the open version. `from`: the version it's the same as, null for one of its own. */
function LevelTile({
  slot,
  boss,
  from,
  open,
  lit,
  onOver,
  onClick,
  ref,
}: {
  slot: Slot;
  boss: string;
  from: string | null;
  open: boolean;
  lit: boolean;
  onOver: () => void;
  onClick: () => void;
  ref?: React.Ref<HTMLDivElement>;
}) {
  return (
    <MotionItem as="div" ref={ref} className="max-w-65 min-w-44 flex-1">
      <button
        type="button"
        aria-current={open}
        onPointerEnter={onOver}
        onFocus={onOver}
        onClick={onClick}
        className={cn(
          "flex h-13 w-full items-center gap-3 rounded-md border-2 px-3 text-left font-talk text-sm whitespace-nowrap transition-colors",
          from ? sharedCls(open, lit) : ownCls(open),
        )}
      >
        <span className={cn("pt-1 font-sans text-xl", from && open && "text-caramel")}>
          {numberOf(slot.id)}
        </span>
        <span className="min-w-0">
          <span className="block truncate font-bold">{boss}</span>
          <span className="block truncate opacity-70">
            {from ? `same as ${from}` : "its own level"}
          </span>
        </span>
      </button>
    </MotionItem>
  );
}

const Add = ({ version }: { version: GameVersion }) => (
  <MotionFollow className="shrink-0">
    <Tooltip label="Another level">
      <button
        type="button"
        aria-label={`Another level for “${version.titel}”`}
        onClick={() => addLevel(version.name)}
        className="grid h-13 w-13 place-items-center rounded-md text-taupe transition-colors hover:bg-ink-3 hover:text-paper"
      >
        <Plus className="h-4 w-4" strokeWidth={2.25} />
      </button>
    </Tooltip>
  </MotionFollow>
);
