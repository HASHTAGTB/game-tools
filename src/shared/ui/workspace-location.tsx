import { useEffect, useState } from "react";
import { STATIC } from "@/shared/lib/env";
import { useGame } from "@/shared/lib/game";
import { forgetToken, getConfig } from "@/shared/lib/githubApi";
import { modeOf, useSaveEngine } from "@/shared/lib/modes";
import { useSaveStatus, type SaveEngine } from "@/shared/lib/saveEngine";
import { cn } from "@game-tools/ui/cn";
import { errorMessage, plural } from "@/shared/lib/utils";
import {
  pickServerRoot,
  reconnectFolder,
  setServerRoot,
  signOut,
  TOOLS_DIR,
  type Location,
} from "@/shared/lib/workspace";
import { Button } from "@game-tools/ui/button";
import { ArmButton } from "@game-tools/ui/confirm";
import { useHistorySource } from "./history-store";
import { SyncFooter } from "./sync-controls";
import { fieldCls } from "@game-tools/ui/field";
import type { ToolData } from "./tool-page";

type Props = {
  /** The tool's store: where its data is, and reload / save / drop. A change of folder reloads it. */
  data: Pick<ToolData, "loc" | "reload" | "flush" | "revert">;
};

/** Sidebar footer shared by every tool: where the data is (the story vault), and saving it to GitHub where the mode
 *  does (modes.ts). */
export function WorkspaceLocation({ data }: Props) {
  const { loc, flush: onFlush, revert: onRevert } = data;
  const engine = useSaveEngine(loc);
  useHistorySource(loc);
  const info = modeOf(loc);
  // the game's data too: tools only read it again on opening when it's a while old (useGame.fresh)
  const onReload = () => {
    (engine?.refresh() ?? Promise.resolve())
      .catch(() => {})
      .finally(() => {
        void data.reload(info.reload.done);
        void useGame.getState().load();
      });
  };

  // the browser forgot the permission (after a restart): one click gives it back
  if (loc && !loc.ready && loc.picked) {
    return (
      <div className="px-4 py-4">
        <button
          onClick={() => reconnectFolder().then(onReload, (e) => data.reload(errorMessage(e)))}
          className="w-full rounded-md bg-paper p-2 text-left text-ink transition-colors hover:bg-bone disabled:opacity-60"
        >
          <span className="block font-sans text-base">Allow folder access</span>
          <span className="mt-0.5 block break-all font-talk text-xs text-ink-3">
            {loc.label}: the browser asks again after a restart.
          </span>
        </button>
      </div>
    );
  }

  return (
    <SyncFooter
      engine={engine}
      data={data}
      onFlush={onFlush}
      onRevert={onRevert}
      onReload={onReload}
      reloadLabel={info.reload.label}
      where={loc?.label ?? ""}
      folderTip={STATIC ? "Where your story is" : "Change the data folder"}
      plainNote={loc?.mode === "server" ? "Straight to the folder" : "In this folder"}
      folder={(close) =>
        STATIC ? (
          loc && <ModePanel loc={loc} engine={engine} onFlush={onFlush} close={close} />
        ) : (
          <ServerFolderPanel
            loc={loc}
            onChanged={(msg) => {
              close();
              void data.reload(msg);
            }}
            close={close}
          />
        )
      }
    />
  );
}

/** A button's work: busy while it runs, its error shown after. */
function useRun() {
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState("");
  const run = async (fn: () => Promise<void>) => {
    setErr("");
    setBusy(true);
    try {
      await fn();
    } catch (e) {
      setErr(errorMessage(e));
    } finally {
      setBusy(false);
    }
  };
  return { busy, err, run };
}

const Err = ({ err }: { err: string }) =>
  err ? <p className="mt-2 text-sm text-coral">{err}</p> : null;

/** The dev server: point it at another folder, typed or picked in the system's dialog. */
function ServerFolderPanel({
  loc,
  onChanged,
  close,
}: {
  loc: Location | null;
  onChanged: (msg: string) => void;
  close: () => void;
}) {
  const [value, setValue] = useState(loc?.label ?? "");
  const { busy, err, run } = useRun();
  useEffect(() => setValue(loc?.label ?? ""), [loc]);

  const use = async (dir: string) => {
    const r = await setServerRoot(dir);
    onChanged(`Using ${r.label}${r.copied ? ` (copied ${plural(r.copied, "file")} there)` : ""}`);
  };
  const saveDir = () => run(() => use(value));
  const chooseDir = () =>
    run(async () => {
      const picked = await pickServerRoot();
      if (picked) await use(picked); // null: dialog closed
    });

  return (
    <>
      <p className="mb-3 text-sm text-bone">
        The story vault. All tools share it and keep their files in its <code>{TOOLS_DIR}</code>{" "}
        folder (hidden in Obsidian, synced by git). Pick it with <b>Browse…</b> or type a path (
        <code>~</code> works). If it has no tool data yet, the current data is copied there.
      </p>
      <div className="flex gap-2">
        <input
          value={value}
          onChange={(e) => setValue(e.target.value)}
          onKeyDown={(e) => e.key === "Enter" && saveDir()}
          autoFocus
          disabled={busy}
          className={cn(fieldCls, "flex-1")}
        />
        <Button size="sm" className="h-9 shrink-0" onClick={chooseDir} disabled={busy}>
          Browse…
        </Button>
      </div>
      {busy && <p className="mt-2 text-sm text-bone">Pick a folder in the dialog that opened.</p>}
      <Err err={err} />
      <div className="mt-3 flex items-center justify-end gap-3">
        <Button size="sm" variant="ghost" onClick={close}>
          Cancel
        </Button>
        <Button size="sm" variant="primary" onClick={saveDir} disabled={busy}>
          Use this folder
        </Button>
      </div>
    </>
  );
}

/** The static build: the mode in use, signing out of GitHub, and switching to another mode (the login screen). */
function ModePanel({
  loc,
  engine,
  onFlush,
  close,
}: {
  loc: Location;
  engine: SaveEngine | null;
  onFlush: () => Promise<void>;
  close: () => void;
}) {
  const info = modeOf(loc);
  const pending = useSaveStatus((s) => s.paths.length);
  const [login, setLogin] = useState("");
  const { busy, err, run } = useRun();
  useEffect(() => {
    void getConfig().then((c) => setLogin(c?.login ?? ""));
  }, [loc]);

  const switchMode = () =>
    run(async () => {
      await onFlush();
      await signOut();
    });
  // GitHub only's unsaved changes are in this browser, for this account: they go too. A folder keeps its own.
  const signOutOfGitHub = () =>
    run(async () => {
      await onFlush();
      if (info.editsInBrowser) await engine?.discard();
      await forgetToken();
      await signOut();
    });

  return (
    <>
      <div className="rounded-md border border-caramel bg-caramel/8 px-3 py-2">
        <span className="block font-sans text-paper">
          {loc.label}
          <span className="ml-2 text-sm text-caramel">in use</span>
        </span>
        <span className="block text-sm text-bone">
          {info.about(login ? `, signed in as ${login}` : "")}
        </span>
      </div>
      <Err err={err} />
      <div className="mt-3 flex items-center gap-3">
        {engine && (
          <ArmButton
            disabled={busy}
            onConfirm={signOutOfGitHub}
            sure={
              info.editsInBrowser && pending
                ? `Discard ${plural(pending, "unsaved change")} and sign out?`
                : "Forget the token and sign out?"
            }
          >
            Sign out of GitHub
          </ArmButton>
        )}
        <span className="flex-1" />
        <Button size="sm" variant="ghost" onClick={close}>
          Close
        </Button>
        <Button size="sm" variant="primary" onClick={switchMode} disabled={busy}>
          Switch…
        </Button>
      </div>
    </>
  );
}
