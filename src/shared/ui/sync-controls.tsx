import { FileDiff, FolderOpen, RefreshCw } from "lucide-react";
import { useState, useSyncExternalStore, type ReactNode } from "react";
import { useGame } from "@/shared/lib/game";
import { defaultMessage, useSaveStatus, type SaveEngine } from "@/shared/lib/saveEngine";
import { cn, errorMessage, plural } from "@/shared/lib/utils";
import { useHotkeys } from "@/shared/lib/hotkeys";
import { Button } from "./button";
import { ArmButton } from "./confirm";
import { fieldCls } from "./field";
import { IconButton } from "./icon-button";
import { Popover, PopoverTitle } from "./popover";
import { mergeSaved, reviewSaved } from "./diff/sessions";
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

/** ".game-tools/timeline/chapters/act-1.json" → "timeline/chapters/act-1" */
const short = (p: string) => p.replace(/^\.game-tools\//, "").replace(/\.json$/, "");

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
  const [busy, setBusy] = useState<Again | "check" | null>(null);
  const [clashes, setClashes] = useState<Clashes | null>(null);
  const [err, setErr] = useState<{ msg: string; again: Again } | null>(null);
  /** The last result, until the next edit. */
  const [note, setNote] = useState("");
  const [folderOpen, setFolderOpen] = useState(false);
  const [changesOpen, setChangesOpen] = useState(false);
  const [message, setMessage] = useState("");

  const n = paths.length;
  const due = n > 0 || unpushed;
  const [seen, setSeen] = useState(n);
  if (n !== seen) {
    setSeen(n);
    if (n > seen) setNote("");
  } // a new edit: the old result is history

  /** Friends' changes came in: the tool shows them. */
  const refreshTools = async (msg: string) => {
    await data.reload(msg);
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
      setNote(r.files ? `${plural(r.files, "file")} saved` : "Already up to date");
      if (withNews) await refreshTools("Merged with friends' changes");
    } catch (e) {
      setErr({ msg: errorMessage(e), again: "save" });
    } finally {
      setBusy(null);
    }
  };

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
      setNote(r.files ? `Got ${plural(r.files, "file")}` : "Up to date");
      await refreshTools(
        r.files ? `Got ${plural(r.files, "changed file")} from GitHub` : "Already up to date",
      );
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

  // Ctrl+S / Cmd+S: save when there is something; with clashes waiting, open them
  useHotkeys(
    {
      "mod+s": () => {
        if (!engine) return;
        if (clashes) void resolve();
        else if (due) void save();
      },
    },
    !!engine,
  );

  const review = (path?: string) => {
    if (!engine) return;
    setChangesOpen(false);
    reviewSaved(engine, data, path).catch((e) => setErr({ msg: errorMessage(e), again: "save" }));
  };

  // ------------------------------------------------------------ the button
  type Look = "save" | "news" | "alert" | "calm";
  let look: Look = "calm",
    label: string,
    sub: string,
    onClick: (() => void) | undefined,
    off = false,
    kbd = false;
  const k = clashes?.paths.length ?? 0;
  if (!engine) {
    label = "All saved";
    sub = plainNote;
    off = true;
  } else if (busy) {
    label = busy === "save" ? "Saving…" : busy === "pull" ? "Getting updates…" : "Looking…";
    sub = "One moment";
    off = true;
  } else if (problem) {
    look = "alert";
    label = "Check again";
    sub = problem;
    onClick = () => void check();
  } else if (clashes) {
    look = "alert";
    label = `Fix ${k} ${k === 1 ? "clash" : "clashes"}`;
    sub = "Changed here and online too";
    onClick = () => void resolve();
  } else if (err) {
    look = "alert";
    label = "Try again";
    sub = err.msg;
    onClick = () => void (err.again === "pull" ? pull() : save());
  } else if (!online && (due || behind)) {
    label = "Offline";
    sub = due ? "Changes wait until you're back" : "Updates wait until you're back";
    off = true;
  } else if (due) {
    look = "save";
    label = "Save online";
    kbd = true;
    onClick = () => void save();
    sub = n ? plural(n, "change") : "Saved here, not online yet";
    if (behind) sub += ", plus news from friends";
  } else if (behind && engine.pull) {
    look = "news";
    label = "Get updates";
    sub = "Friends saved new changes";
    onClick = () => void pull();
  } else {
    label = "All saved";
    sub = note || (online ? "Backed up online" : "Offline");
    onClick = () => void check();
  }

  const LOOKS: Record<Look, string> = {
    save: "bg-paper text-ink hover:bg-bone",
    news: "bg-caramel text-ink hover:bg-paper",
    alert: "bg-coral text-ink hover:bg-paper",
    calm: "border border-ink-line text-bone hover:border-taupe hover:text-paper",
  };
  const filled = look !== "calm";

  return (
    <div className="px-4 py-4">
      <button
        disabled={off || !onClick}
        onClick={onClick}
        title={look === "alert" ? sub : undefined}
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
        {engine && n > 0 && (
          <Popover
            open={changesOpen}
            onOpenChange={(o) => {
              setChangesOpen(o);
              if (o) setMessage(defaultMessage(paths));
            }}
            side="top"
            align="start"
            className="w-md"
            trigger={
              <span className="relative">
                <IconButton icon={FileDiff} label="Review changes" tooltipSide="top" />
                <span className="pointer-events-none absolute -top-0.5 -right-0.5 grid min-w-4 place-items-center rounded-full bg-caramel px-1 font-sans text-[10px] leading-4 text-ink">
                  {n}
                </span>
              </span>
            }
          >
            <PopoverTitle>Unsaved changes</PopoverTitle>
            <ul className="mb-3 max-h-40 overflow-y-auto font-talk text-sm text-bone">
              {paths.map((p) => (
                <li key={p}>
                  <button
                    onClick={() => review(p)}
                    title="See what changed in it"
                    className="w-full truncate rounded-sm text-left underline-offset-4 hover:text-paper hover:underline"
                  >
                    {short(p)}
                  </button>
                </li>
              ))}
            </ul>
            <input
              value={message}
              onChange={(e) => setMessage(e.target.value)}
              aria-label="Commit message"
              disabled={!!busy}
              autoFocus
              className={fieldCls}
              onKeyDown={(e) => {
                if (e.key === "Enter") {
                  setChangesOpen(false);
                  void save(message);
                }
              }}
            />
            {behind && (
              <p className="mt-2 text-sm text-taupe">
                Friends saved new changes too. They're mixed in when you save.
              </p>
            )}
            <div className="mt-3 flex items-center gap-3">
              <ArmButton
                disabled={!!busy}
                sure="Really discard?"
                onConfirm={async () => {
                  await onRevert(() => engine.discard());
                  setChangesOpen(false);
                }}
              >
                Discard all
              </ArmButton>
              <Button size="sm" onClick={() => review()} disabled={!!busy}>
                See changes
              </Button>
              <span className="flex-1" />
              <Button
                size="sm"
                variant="primary"
                disabled={!!busy}
                onClick={() => {
                  setChangesOpen(false);
                  void save(message);
                }}
              >
                Save
              </Button>
            </div>
          </Popover>
        )}
        <span className="ml-1.5 min-w-0 flex-1 truncate font-talk text-xs text-taupe" title={where}>
          {where || "…"}
        </span>
      </div>
    </div>
  );
}
