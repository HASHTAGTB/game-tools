import { FileDiff, FolderOpen, History, RefreshCw } from "lucide-react";
import { useRef, useState, useSyncExternalStore, type ReactNode } from "react";
import { useGame } from "@/shared/lib/game";
import { defaultMessage, useSaveStatus, type SaveEngine } from "@/shared/lib/saveEngine";
import { cn } from "@game-tools/ui/cn";
import { errorMessage, plural } from "@/shared/lib/utils";
import { useHotkeys } from "@/shared/lib/hotkeys";
import { IconButton } from "@game-tools/ui/icon-button";
import { Popover, PopoverTitle } from "@game-tools/ui/popover";
import { mergeSaved, reviewSaved } from "./diff/sessions";
import { noteOutside } from "./diff/store";
import { openHistory, useHistory } from "./history-store";
import type { ToolData } from "./tool-page";

/** The sidebar footer: one big button that always holds the next thing to do, and a few small icons.
 *
 *  The button, most urgent first:
 *    working            Saving… / Getting updates…            (disabled)
 *    git unreadable     Check again                           (the folder is on another branch, …)
 *    clashes waiting    Fix 2 clashes                         (opens the merge; stays until they're settled)
 *    last try failed    Try again                             (repeats what failed)
 *    offline            Offline                               (disabled; edits wait where they are)
 *    unsaved changes    Save online                           (also takes in friends' changes: Save pulls first)
 *    only news          Get updates
 *    nothing            All saved                             (click: look for news) */

type Again = "save" | "pull";
type Clashes = { paths: string[]; from: Again };

const subscribe = (cb: () => void) => {
  addEventListener("online", cb);
  addEventListener("offline", cb);
  return () => {
    removeEventListener("online", cb);
    removeEventListener("offline", cb);
  };
};
const useOnline = () =>
  useSyncExternalStore(
    subscribe,
    () => navigator.onLine,
    () => true,
  );

type Props = {
  /** Null for the modes that only write to disk: then the button just says it's saved. */
  engine: SaveEngine | null;
  /** The tool, for the Changes view (it writes the edits out first and reloads after). */
  data: Pick<ToolData, "flush" | "reload">;
  onFlush: () => Promise<void>;
  /** Throw away the tool's in-memory edits: stop autosaving, wait for any write in progress, run `drop` (which drops
   *  the pending changes), then reload without writing anything first. */
  onRevert: (drop: () => Promise<void>) => Promise<void>;
  onReload: () => void;
  reloadLabel: string;
  /** Where the story is (shown small, beside the icons). */
  where: string;
  folderTip: string;
  /** The folder icon's popup. */
  folder: (close: () => void) => ReactNode;
  /** What "All saved" says under it, when there is no engine. */
  plainNote: string;
};

/** Saving and getting updates: what's running, what went wrong, and the last result. */
function useSync(
  engine: SaveEngine | null,
  data: Pick<ToolData, "flush" | "reload">,
  onFlush: () => Promise<void>,
  onRevert: Props["onRevert"],
) {
  const { paths, behind } = useSaveStatus();
  const [busy, setBusy] = useState<Again | "check" | null>(null);
  const [clashes, setClashes] = useState<Clashes | null>(null);
  const [err, setErr] = useState<{ msg: string; again: Again } | null>(null);
  /** The last result, until the next edit. */
  const [note, setNote] = useState("");

  const n = paths.length;
  const [seen, setSeen] = useState(n);
  if (n !== seen) {
    setSeen(n);
    if (n > seen) setNote("");
  } // a new edit: the old result is history

  /** Friends' changes came in: the tool shows them, and the notice leads to the History popup. */
  const refreshTools = async (msg: string) => {
    await data.reload("");
    noteOutside(msg);
    void useGame.getState().load();
  };

  const save = async (msg?: string): Promise<void> => {
    if (!engine || busy) return;
    setErr(null);
    setBusy("save");
    const withNews = behind;
    try {
      await onFlush();
      const r = await engine.save(
        (msg ?? "").trim() || defaultMessage(useSaveStatus.getState().paths),
      );
      if (!r.ok) {
        setClashes({ paths: r.conflicts, from: "save" });
        return;
      }
      setClashes(null);
      setNote(
        (r.files ? `${plural(r.files, "file")} saved` : "Already up to date") +
          missingNote(r.missing),
      );
      if (withNews) await refreshTools("Merged with friends' changes");
    } catch (e) {
      setErr({ msg: errorMessage(e), again: "save" });
    } finally {
      setBusy(null);
    }
  };

  // the commit box keeps `run` while the view is open: it must see this render's busy, behind, onFlush
  const latestSave = useRef(save);
  latestSave.current = save;

  const pull = async (): Promise<void> => {
    if (!engine?.pull || busy) return;
    setErr(null);
    setBusy("pull");
    try {
      await onFlush();
      const r = await engine.pull();
      if (!r.ok) {
        setClashes({ paths: r.conflicts, from: "pull" });
        return;
      }
      setClashes(null);
      setNote((r.files ? `Got ${plural(r.files, "file")}` : "Up to date") + missingNote(r.missing));
      if (r.files) await refreshTools(`Got ${plural(r.files, "changed file")} from GitHub`);
      else await data.reload("Already up to date");
    } catch (e) {
      setErr({ msg: errorMessage(e), again: "pull" });
    } finally {
      setBusy(null);
    }
  };

  /** Clashes: the merge view, then the save or update that stopped runs again. Closing it keeps them listed. */
  const resolve = async () => {
    if (!engine || !clashes) return;
    const { paths: files, from } = clashes;
    try {
      await mergeSaved(
        engine,
        data,
        files,
        async () => {
          setClashes(null);
          await (from === "pull" ? pull() : save());
        },
        from === "pull" ? "Then the updates are taken." : "Then it's saved.",
      );
    } catch (e) {
      setErr({ msg: errorMessage(e), again: from });
    }
  };

  const check = async () => {
    if (!engine || busy) return;
    setBusy("check");
    try {
      await engine.refresh();
      setNote("Up to date");
    } catch (e) {
      setErr({ msg: errorMessage(e), again: "pull" });
    } finally {
      setBusy(null);
    }
  };

  const review = (focus?: string) => {
    if (!engine) return;
    const { paths: now, behind: news } = useSaveStatus.getState();
    reviewSaved(engine, data, {
      focus,
      save: {
        message: defaultMessage(now),
        behind: news,
        run: (msg) => void latestSave.current(msg),
        discardAll: () => onRevert(() => engine.discard()),
      },
    }).catch((e) => setErr({ msg: errorMessage(e), again: "save" }));
  };

  return { busy, clashes, err, note, save, pull, resolve, check, review };
}

type Sync = ReturnType<typeof useSync>;

type Look = "save" | "news" | "alert" | "calm";
type Next = {
  look: Look;
  label: string;
  sub: string;
  onClick?: () => void;
  /** disabled */
  off?: boolean;
  /** shows Ctrl+S */
  kbd?: boolean;
};

const BUSY_LABEL = { save: "Saving…", pull: "Getting updates…", check: "Looking…" } as const;

type Status = { n: number; due: boolean; behind: boolean; problem: string | null; online: boolean };

/** The big button: the next thing to do, most urgent first (the list at the top of this file). */
function nextAction(
  engine: SaveEngine | null,
  sync: Sync,
  status: Status,
  plainNote: string,
): Next {
  if (!engine) return { look: "calm", label: "All saved", sub: plainNote, off: true };
  if (sync.busy)
    return { look: "calm", label: BUSY_LABEL[sync.busy], sub: "One moment", off: true };
  return alertAction(sync, status.problem) ?? quietAction(engine, sync, status);
}

/** Something stopped: the folder can't be read, clashes wait, or the last try failed. */
function alertAction(sync: Sync, problem: string | null): Next | null {
  const { clashes, err } = sync;
  if (problem)
    return { look: "alert", label: "Check again", sub: problem, onClick: () => void sync.check() };
  if (clashes) {
    const k = clashes.paths.length;
    return {
      look: "alert",
      label: `Fix ${k} ${k === 1 ? "clash" : "clashes"}`,
      sub: "Changed here and online too",
      onClick: () => void sync.resolve(),
    };
  }
  if (err)
    return {
      look: "alert",
      label: "Try again",
      sub: err.msg,
      onClick: () => void (err.again === "pull" ? sync.pull() : sync.save()),
    };
  return null;
}

/** All is well: offline, something to save, news to get, or nothing. */
function quietAction(engine: SaveEngine, sync: Sync, status: Status): Next {
  const { n, due, behind, online } = status;
  if (!online && (due || behind))
    return {
      look: "calm",
      label: "Offline",
      sub: due ? "Changes wait until you're back" : "Updates wait until you're back",
      off: true,
    };
  if (due) {
    const sub = n ? plural(n, "change") : "Saved here, not online yet";
    return {
      look: "save",
      label: "Save online",
      kbd: true,
      onClick: () => void sync.save(),
      sub: behind ? `${sub}, plus news from friends` : sub,
    };
  }
  if (behind && engine.pull)
    return {
      look: "news",
      label: "Get updates",
      sub: "Friends saved new changes",
      onClick: () => void sync.pull(),
    };
  return {
    look: "calm",
    label: "All saved",
    sub: sync.note || (online ? "Backed up online" : "Offline"),
    onClick: () => void sync.check(),
  };
}

/** After a save or pull: the files whose media GitHub's Git LFS doesn't have (they stay as pointers). */
function missingNote(missing: string[] | undefined) {
  if (!missing?.length) return "";
  const names = missing.map((p) => p.slice(p.lastIndexOf("/") + 1));
  const some = names.slice(0, 2).join(", ") + (names.length > 2 ? ", …" : "");
  return `. GitHub is missing the media of ${plural(missing.length, "file")} (${some}): pushed without git-lfs`;
}

const LOOKS: Record<Look, string> = {
  save: "bg-paper text-ink hover:bg-bone",
  news: "bg-caramel text-ink hover:bg-paper",
  alert: "bg-coral text-ink hover:bg-paper",
  calm: "border border-ink-line text-bone hover:border-taupe hover:text-paper",
};

function NextButton({ look, label, sub, onClick, off = false, kbd = false }: Next) {
  const filled = look !== "calm";
  return (
    <button
      disabled={off || !onClick}
      onClick={onClick}
      title={look === "alert" || sub.length > 40 ? sub : undefined}
      className={cn(
        "group w-full rounded-md px-3 py-2 text-left font-sans transition-colors disabled:cursor-default",
        LOOKS[look],
        off && "opacity-70",
      )}
    >
      <span className="flex items-baseline gap-2">
        <span
          className={cn(
            "flex-1 text-base underline-offset-4 decoration-2",
            !filled && onClick && "group-hover:underline",
          )}
        >
          {label}
        </span>
        {kbd && <kbd className="font-talk text-xs text-ink-3">Ctrl+S</kbd>}
      </span>
      <span
        className={cn(
          "mt-0.5 line-clamp-2 block font-talk text-xs",
          filled ? "text-ink-3" : "text-taupe",
        )}
      >
        {sub}
      </span>
    </button>
  );
}

/** The History popup's icon, where the folder has git history. */
function HistoryButton() {
  const has = useHistory((s) => !!s.source);
  return has ? (
    <IconButton icon={History} label="History" tooltipSide="top" onClick={openHistory} />
  ) : null;
}

/** The changes icon, while there are unsaved changes: opens the Changes view right away (the commit box is in it);
 *  the badge counts unsaved files. */
function ReviewButton({ sync, n }: { sync: Sync; n: number }) {
  return (
    <span className="relative">
      <IconButton
        icon={FileDiff}
        label="Review changes"
        tooltipSide="top"
        onClick={() => sync.review()}
      />
      <span className="pointer-events-none absolute -top-0.5 -right-0.5 grid min-w-4 place-items-center rounded-full bg-caramel px-1 font-sans text-[10px] leading-4 text-ink">
        {n}
      </span>
    </span>
  );
}

export function SyncFooter({
  engine,
  data,
  onFlush,
  onRevert,
  onReload,
  reloadLabel,
  where,
  folderTip,
  folder,
  plainNote,
}: Props) {
  const { paths, unpushed, behind, problem } = useSaveStatus();
  const online = useOnline();
  const sync = useSync(engine, data, onFlush, onRevert);
  const [folderOpen, setFolderOpen] = useState(false);
  const n = paths.length;
  const due = n > 0 || unpushed;

  // Ctrl+S / Cmd+S: save when there is something; with clashes waiting, open them
  useHotkeys(
    {
      "mod+s": () => {
        if (!engine) return;
        if (sync.clashes) void sync.resolve();
        else if (due) void sync.save();
      },
    },
    !!engine,
  );

  const next = nextAction(engine, sync, { n, due, behind, problem, online }, plainNote);

  return (
    <div className="px-4 py-4">
      <NextButton {...next} />

      <div className="mt-1.5 flex items-center gap-0.5">
        <Popover
          open={folderOpen}
          onOpenChange={setFolderOpen}
          side="top"
          align="start"
          className="w-md"
          trigger={<IconButton icon={FolderOpen} label={folderTip} tooltipSide="top" />}
        >
          <PopoverTitle>Your story</PopoverTitle>
          {folder(() => setFolderOpen(false))}
        </Popover>
        <IconButton icon={RefreshCw} onClick={onReload} tooltipSide="top" label={reloadLabel} />
        <HistoryButton />
        {engine && n > 0 && <ReviewButton sync={sync} n={n} />}
        <span className="ml-1.5 min-w-0 flex-1 truncate font-talk text-xs text-taupe" title={where}>
          {where || "…"}
        </span>
      </div>
    </div>
  );
}
