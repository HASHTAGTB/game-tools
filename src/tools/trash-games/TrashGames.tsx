import { useDeferredValue, useEffect, useMemo, useState } from "react";
import { Minus, Paperclip, Play, Plus, Square, StepForward } from "lucide-react";
import { Button } from "@game-tools/ui/button";
import { Fold, FoldChevron } from "@game-tools/ui/collapsible";
import { IconButton } from "@game-tools/ui/icon-button";
import { Tooltip } from "@game-tools/ui/tooltip";
import { TOOLS } from "@/app/tools";
import { useHotkeys } from "@/shared/lib/hotkeys";
import { usePick } from "@/shared/lib/usePick";
import { errorMessage } from "@/shared/lib/utils";
import { BarTitle, EmptyState, NotReady, ToolPage } from "@/shared/ui/tool-page";
import { Sidebar } from "./Sidebar";
import { useOpen, useTrash, type Open } from "./state";
import {
  copySelected,
  duplicateSelected,
  isThing,
  nudge,
  paste,
  removeSelected,
} from "./xp-platformer/actions";
import { Board } from "./xp-platformer/Board";
import { ChecksButton } from "./xp-platformer/Checks";
import { check, useGameCode, type Problem } from "./xp-platformer/game";
import { GESTURES } from "./xp-platformer/help";
import { numberOf, RASTER, type Files } from "./xp-platformer/level";
import { Overview } from "./xp-platformer/Overview";
import { Palette } from "./xp-platformer/Palette";
import { Panel } from "./xp-platformer/Panel";
import { Player } from "./xp-platformer/Player";
import { useBoard } from "./xp-platformer/view";

const NONE: Problem[] = [];

/** Satoru's games. There's one so far, so the page is its editor; the next one gets its own folder and a row in the
 *  sidebar's Games. */
export default function TrashGames() {
  const s = usePick(
    useTrash,
    "files",
    "selection",
    "loc",
    "loaded",
    "error",
    "notice",
    "conflicts",
    "canUndo",
    "canRedo",
    "playing",
    "undo",
    "redo",
    "resolveConflict",
    "conflictVersions",
    "setError",
    "setNotice",
    "reload",
    "flush",
    "revert",
  );
  const open = useOpen();
  const loads = useGameCode((g) => g.loads);
  useEffect(() => useTrash.getState().init(), []);

  // checked a moment behind the edits, so dragging stays smooth
  const later = useDeferredValue(s.files);
  const openId = open?.id;
  const problems = useMemo(
    () => (openId && loads ? checked(later, openId) : NONE),
    [later, openId, loads],
  );
  useKeys(open, !!s.playing);
  const asideOpen = useOnceLetGo(!!s.selection.length && !s.playing);

  return (
    <ToolPage
      tool={TOOLS.trashGames}
      data={s}
      sidebar={<Sidebar />}
      aside={open && <Panel open={open} />}
      asideOpen={asideOpen}
      bar={{
        title: <Title open={open} />,
        view: open && !s.playing && <BoardTools />,
        below: open && !s.playing && <FoldingOverview />,
        undo: { undo: s.undo, redo: s.redo, canUndo: s.canUndo, canRedo: s.canRedo },
        actions: open && <Actions problems={problems} />,
        help: {
          items: GESTURES,
          intro:
            "Over the board is every version, in the order of the story. A line joins those that use the same levels, dashed where only some are the same. Changing a level that's the same as another version's makes it one of its own. The files are the game's, and playing runs Satoru's real code.",
        },
      }}
      conflicts={s.conflicts.map((c) => ({
        key: c.path,
        label: c.label,
        deleted: c.theirs === null,
        versions: () => s.conflictVersions(c.path),
      }))}
      onResolve={s.resolveConflict}
    >
      <Content open={open} problems={problems} />
    </ToolPage>
  );
}

/** `value`, but never changing in the middle of a drag: the board would get narrower under the pointer. */
function useOnceLetGo(value: boolean) {
  const dragging = useBoard((b) => b.dragging);
  const [held, setHeld] = useState(value);
  if (!dragging && held !== value) setHeld(value);
  return held;
}

/** The page's middle: the board, or the game while it's played. */
function Content({ open, problems }: { open: Open | null; problems: Problem[] }) {
  const s = usePick(useTrash, "loc", "loaded", "playing", "reload");
  const game = usePick(useGameCode, "status", "error");
  if (!s.loaded) return <NotReady loc={s.loc} />;
  if (game.status === "error")
    return (
      <EmptyState title="The game couldn't be started.">
        <p className="mb-3 whitespace-pre-wrap">{game.error}</p>
        <Button onClick={() => void s.reload("Loaded again")}>Try again</Button>
      </EmptyState>
    );
  if (game.status === "loading") return <EmptyState title="Starting Python and the game…" />;
  if (!open) return <NoLevel />;
  if (s.playing) return <Player id={open.id} at={s.playing.at} />;
  return (
    <>
      <Board key={open.id} open={open} problems={problems} />
      <Palette open={open} />
    </>
  );
}

const NoLevel = () => (
  <>
    <Overview />
    <EmptyState title="No level open.">Pick one above.</EmptyState>
  </>
);

/** What's open. Outside of a test it also shows and hides the overview, to pick another one from. */
function Title({ open }: { open: Open | null }) {
  const s = usePick(useTrash, "playing", "overview", "toggleOverview");
  const title = <BarTitle placeholder="No level open">{open && titleOf(open)}</BarTitle>;
  if (!open || s.playing) return title;
  return (
    <Tooltip label={s.overview ? "Hide the versions" : "Show all versions"} kbd="V" side="bottom">
      <button
        type="button"
        aria-expanded={s.overview}
        onClick={s.toggleOverview}
        className="group flex min-w-0 items-center gap-1.5"
      >
        {title}
        <FoldChevron
          open={s.overview}
          className="text-taupe transition-[color,rotate,transform] group-hover:text-paper"
        />
      </button>
    </Tooltip>
  );
}

const FoldingOverview = () => (
  <Fold open={useTrash((s) => s.overview)} className="shrink-0">
    <Overview />
  </Fold>
);

/** The version, and which of its levels if it can have several. */
const titleOf = ({ id, version }: Open) =>
  version.kann.includes("mehrere_level")
    ? `${version.titel}, level ${numberOf(id)}`
    : version.titel;

function Actions({ problems }: { problems: Problem[] }) {
  const s = usePick(useTrash, "playing", "play", "stop");
  return (
    <>
      <ChecksButton problems={problems} />
      {s.playing ? (
        <Button size="sm" variant="quiet" onClick={s.stop}>
          <Square className="h-4 w-4" />
          Stop
        </Button>
      ) : (
        <>
          <IconButton
            icon={StepForward}
            size="sm"
            tooltipSide="bottom"
            label="Play from Clippy (or from the pointer)"
            kbd="P"
            onClick={playHere}
          />
          <Button size="sm" variant="quiet" onClick={() => void s.play(null)}>
            <Play className="h-4 w-4" />
            Play
          </Button>
        </>
      )}
    </>
  );
}

function checked(files: Files, id: string): Problem[] {
  try {
    return check(files, id);
  } catch (e) {
    const message = `The game can't read this level: ${errorMessage(e).trim().split("\n").at(-1)}`;
    return [{ level: "error", message, ids: [], x: null }];
  }
}

/** Starts just as Clippy was put (what he stands on, upside down, what's open), else under the pointer, else in the
 *  middle of what the board shows. */
function playHere() {
  const { clippy, pointer, view, size } = useBoard.getState();
  const at = pointer ?? { x: view.x + size.w / view.z / 2, hoch: 1100 };
  void useTrash.getState().play(clippy ?? { ...at, an: null, auf: "" });
}

/** The board's keys. While playing, the game has them all (Player). */
function useKeys(open: Open | null, playing: boolean) {
  const st = useTrash.getState;
  const bare = (run: () => void | false) => ({ run, inFields: false });
  const move = (dx: number, dy: number) => ({
    run: () => (open ? nudge(open, dx * RASTER, dy * RASTER) : false),
  });
  useHotkeys(
    {
      "mod+z": bare(() => st().undo()),
      "mod+shift+z": bare(() => st().redo()),
      "mod+y": bare(() => st().redo()),
      "mod+c": bare(() => (open ? copySelected(open.level) : false)),
      "mod+v": bare(() => (open ? paste(open) : false)),
      "mod+d": bare(() => (open ? duplicateSelected(open) : false)),
      "mod+a": bare(() => {
        if (open) st().select([...open.level.dinge, ...open.level.dateien].map((t) => t.id));
      }),
      "mod+backspace": bare(removeSelected),
      delete: removeSelected,
      p: playHere,
      v: () => st().toggleOverview(),
      arrowleft: move(-1, 0),
      arrowright: move(1, 0),
      arrowup: move(0, 1),
      arrowdown: move(0, -1),
      "shift+arrowleft": move(-10, 0),
      "shift+arrowright": move(10, 0),
      "shift+arrowup": move(0, 10),
      "shift+arrowdown": move(0, -10),
      escape: () => {
        const { stamp, clippy, set } = useBoard.getState();
        if (stamp) set({ stamp: null });
        else if (clippy) set({ clippy: null });
        else if (st().selection.some((x) => isThing(x) || x)) st().select([]);
        else return false;
      },
    },
    !!open && !playing,
  );
}

/** Clippy and the zoom. */
function BoardTools() {
  const { clippy, set: put } = usePick(useBoard, "clippy", "set");
  const getClippy = () => {
    const { view, size } = useBoard.getState();
    const x = view.x + size.w / view.z / 2;
    put({ clippy: clippy ? null : { x, hoch: 900, an: null, auf: "", held: false } });
  };
  const zoom = (by: number) => {
    const { view, size, set } = useBoard.getState();
    const z = view.z * by;
    set({ view: { ...view, z, x: view.x + (size.w / view.z - size.w / z) / 2 } });
  };
  return (
    <>
      <IconButton
        icon={Paperclip}
        size="sm"
        tooltipSide="bottom"
        label={clippy ? "Put Clippy away" : "Get Clippy: where can he go from here?"}
        kbd={clippy ? "Esc" : "Right-click"}
        pressed={!!clippy}
        onClick={getClippy}
      />
      <IconButton
        icon={Minus}
        size="sm"
        tooltipSide="bottom"
        label="Zoom out"
        kbd="Ctrl+scroll"
        onClick={() => zoom(0.8)}
      />
      <IconButton
        icon={Plus}
        size="sm"
        tooltipSide="bottom"
        label="Zoom in"
        kbd="Ctrl+scroll"
        onClick={() => zoom(1.25)}
      />
    </>
  );
}
