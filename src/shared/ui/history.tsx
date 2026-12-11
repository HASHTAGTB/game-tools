import { Dialog } from "@base-ui/react/dialog";
import { X } from "lucide-react";
import { useEffect, useEffectEvent, useState, type CSSProperties } from "react";
import { openerFor, type Opener } from "@/app/fileTools";
import { authorColors } from "@/shared/lib/authors";
import { UNKNOWN_COLOR } from "@/shared/lib/colors";
import type { Commit, FileChange, HistorySource } from "@/shared/lib/history";
import { errorMessage } from "@/shared/lib/utils";
import { cn } from "@game-tools/ui/cn";
import { IconButton } from "@game-tools/ui/icon-button";
import { MenuMarker } from "@game-tools/ui/menu";
import { bloomCls } from "@game-tools/ui/motion";
import { Counts } from "./diff/FileBox";
import { closeHistory, useHistory } from "./history-store";

/** The History popup: the story folder's commits on the left (newest first, 50 at a time), the files the picked one
 *  changed on the right with their added/removed line counts. A file a tool opens is a button that opens it there;
 *  the rest are listed greyed below. Opened from the sidebar footer's History icon and from "changed" notices.
 *  Mounted once, in main.tsx (it opens files through the router, which the tool pages must not import). */
export function HistoryPopup() {
  const { open, opened, source } = useHistory();
  return (
    <Dialog.Root open={open && !!source} onOpenChange={(o) => !o && closeHistory()}>
      <Dialog.Portal>
        <Dialog.Backdrop className="fixed inset-0 z-50 bg-black/40 transition-opacity duration-200 data-starting-style:opacity-0 data-ending-style:opacity-0" />
        <Dialog.Popup
          style={{ outline: "none" }}
          className={cn(
            "fixed top-1/2 left-1/2 z-50 flex h-[min(600px,85vh)] w-[min(920px,94vw)] -translate-x-1/2 -translate-y-1/2 flex-col overflow-hidden rounded-lg border border-ink-line bg-ink font-talk text-sm text-paper shadow-panel",
            bloomCls,
          )}
        >
          <header className="flex h-11 shrink-0 items-center gap-3 border-b border-ink-line/60 pr-2 pl-5">
            <Dialog.Title className="font-sans text-base text-paper">History</Dialog.Title>
            <IconButton
              icon={X}
              size="sm"
              label="Close"
              tooltipSide="bottom"
              className="ml-auto"
              onClick={closeHistory}
            />
          </header>
          {source && <Body key={opened} source={source} />}
        </Dialog.Popup>
      </Dialog.Portal>
    </Dialog.Root>
  );
}

const PAGE = 50;

/** The commits, a page at a time; the first page picks the newest. Once per opening (Body is keyed by it). */
function useCommits(source: HistorySource, pick: (oid: string | null) => void) {
  const [commits, setCommits] = useState<Commit[] | null>(null);
  const [more, setMore] = useState(false);
  const [loading, setLoading] = useState(false);
  const [err, setErr] = useState("");
  const load = async (skip: number) => {
    setLoading(true);
    try {
      const page = (await source.commits(skip, PAGE)) ?? [];
      setCommits((c) => [...(skip ? (c ?? []) : []), ...page]);
      setMore(page.length === PAGE);
      if (!skip) pick(page[0]?.oid ?? null);
    } catch (e) {
      setErr(errorMessage(e));
    } finally {
      setLoading(false);
    }
  };
  const first = useEffectEvent(() => void load(0));
  useEffect(() => first(), []);
  return {
    commits,
    err,
    loading,
    /** "Show more" is there (or "Loading…" before the first page). */
    more: more || (loading && !commits),
    loadMore: () => void load(commits?.length ?? 0),
  };
}

/** Each author's badge colour: the colour of the character they write. */
function useAuthorColors() {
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

function Body({ source }: { source: HistorySource }) {
  const [picked, setPicked] = useState<string | null>(null);
  const list = useCommits(source, setPicked);
  const commit = list.commits?.find((c) => c.oid === picked) ?? null;
  return (
    <div className="grid min-h-0 flex-1 grid-cols-[minmax(0,320px)_minmax(0,1fr)]">
      <CommitList {...list} picked={picked} onPick={setPicked} />
      {commit ? <Files key={commit.oid} source={source} commit={commit} /> : <div />}
    </div>
  );
}

function CommitList({
  commits,
  err,
  loading,
  more,
  loadMore,
  picked,
  onPick,
}: ReturnType<typeof useCommits> & { picked: string | null; onPick: (oid: string) => void }) {
  const colorOf = useAuthorColors();
  return (
    <div className="min-h-0 overflow-y-auto border-r border-ink-line/60 py-2 pr-2 pl-3">
      {err && <p className="px-2 py-1 text-coral">{err}</p>}
      {commits && !commits.length && <p className="px-2 py-1 text-taupe">No commits yet.</p>}
      <ul className="relative border-l-2 border-bone/40">
        {commits?.map((c) => (
          <CommitRow
            key={c.oid}
            c={c}
            color={colorOf(c.author)}
            active={c.oid === picked}
            onPick={onPick}
          />
        ))}
      </ul>
      {more && (
        <button
          type="button"
          disabled={loading}
          onClick={loadMore}
          className="mt-2 w-full rounded-md px-2 py-1.5 text-left text-caramel transition-colors hover:bg-paper/5 disabled:text-taupe"
        >
          {loading ? "Loading…" : "Show more"}
        </button>
      )}
    </div>
  );
}

function when(ms: number) {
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

function CommitRow({
  c,
  color,
  active,
  onPick,
}: {
  c: Commit;
  color: string;
  active: boolean;
  onPick: (oid: string) => void;
}) {
  return (
    <li className="relative">
      {active && <MenuMarker layoutId="history-commit" />}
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
        <span className="flex min-w-0 items-center gap-1.5 text-xs text-taupe">
          <span
            aria-hidden
            className="h-2 w-2 shrink-0 rounded-full"
            style={{ background: color }}
          />
          <span className="truncate">{c.author}</span>
          <span className="shrink-0">· {when(c.time)}</span>
        </span>
      </button>
    </li>
  );
}

type Row = FileChange & { opener: Opener | null };

function Files({ source, commit }: { source: HistorySource; commit: Commit }) {
  const [files, setFiles] = useState<FileChange[] | null>(null);
  const [err, setErr] = useState("");
  // once per commit (Files is keyed by it)
  const read = useEffectEvent(() => {
    source.files(commit).then(setFiles, (e: unknown) => setErr(errorMessage(e)));
  });
  useEffect(() => read(), []);

  const rows: Row[] = (files ?? [])
    .map((f) => ({ ...f, opener: f.status === "deleted" ? null : openerFor(f.path) }))
    .sort((a, b) => Number(!a.opener) - Number(!b.opener) || a.path.localeCompare(b.path));
  const openable = rows.filter((r) => r.opener);
  const rest = rows.filter((r) => !r.opener);
  const open = (r: Row) => {
    closeHistory();
    r.opener?.open();
  };

  return (
    <div className="flex min-h-0 flex-col">
      <div className="shrink-0 border-b border-ink-line/60 px-5 py-2.5">
        <p className="truncate text-base text-paper" title={commit.message}>
          {commit.message || "(no message)"}
        </p>
        <p className="mt-0.5 text-xs text-taupe">
          {commit.author} · {new Date(commit.time).toLocaleString()} ·{" "}
          <span className="font-mono">{commit.oid.slice(0, 7)}</span>
        </p>
      </div>
      <div
        className="min-h-0 flex-1 overflow-y-auto px-3 py-2"
        style={{ "--a": "var(--color-coral)", "--b": "var(--color-butter)" } as CSSProperties}
      >
        {err && <p className="px-2 py-1 text-coral">{err}</p>}
        {!files && !err && <p className="px-2 py-1 text-taupe">Loading…</p>}
        {files && !files.length && <p className="px-2 py-1 text-taupe">No files changed.</p>}
        <ul>
          {openable.map((r) => (
            <li key={r.path}>
              <button
                type="button"
                onClick={() => open(r)}
                title={`Open in ${r.opener!.tool.name}`}
                className="group flex h-8 w-full items-center gap-3 rounded-md px-2 text-left transition-colors hover:bg-paper/5"
              >
                <FileLine r={r} />
                <span className="shrink-0 text-xs text-taupe opacity-0 transition-opacity group-hover:opacity-100 group-focus-visible:opacity-100">
                  {r.opener!.tool.name}
                </span>
              </button>
            </li>
          ))}
        </ul>
        {rest.length > 0 && (
          <>
            {openable.length > 0 && <div className="mx-2 my-2 border-t border-ink-line/60" />}
            <ul className="opacity-60">
              {rest.map((r) => (
                <li
                  key={r.path}
                  title={r.status === "deleted" ? "Deleted" : "No tool opens this file"}
                  className="flex h-8 items-center gap-3 px-2"
                >
                  <FileLine r={r} />
                </li>
              ))}
            </ul>
          </>
        )}
      </div>
    </div>
  );
}

function FileLine({ r }: { r: Row }) {
  const cut = r.path.lastIndexOf("/") + 1;
  return (
    <>
      <span
        className={cn(
          "min-w-0 flex-1 truncate",
          r.status === "deleted" && "line-through decoration-taupe",
        )}
        title={r.path}
      >
        <span className="text-taupe">{r.path.slice(0, cut)}</span>
        <span className={r.opener ? "text-paper" : "text-bone"}>{r.path.slice(cut)}</span>
      </span>
      {r.status === "added" && <span className="shrink-0 text-xs text-butter">new</span>}
      {r.status === "deleted" && <span className="shrink-0 text-xs text-coral">deleted</span>}
      {r.binary ? (
        <span className="shrink-0 text-xs text-taupe">file</span>
      ) : (
        <Counts removed={r.removed} added={r.added} />
      )}
    </>
  );
}
