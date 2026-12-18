import { useEffect, useMemo, useRef, useState } from "react";
import { useMemoOn } from "@/shared/lib/useMemoOn";
import { ArrowLeft, BookmarkPlus, Minus, Plus, SquarePlus } from "lucide-react";
import { TOOLS } from "@/app/tools";
import { isTyping, useHotkeys } from "@/shared/lib/hotkeys";
import { cn } from "@game-tools/ui/cn";
import { uniqueId } from "@/shared/lib/utils";
import { Button } from "@game-tools/ui/button";
import { Chip } from "@game-tools/ui/chip";
import { IconButton } from "@game-tools/ui/icon-button";
import { AnimatePresence, m, spring } from "@game-tools/ui/motion";
import { MotionItem, MotionList } from "@game-tools/ui/motion-list";
import { Popover, PopoverTitle } from "@game-tools/ui/popover";
import { Segmented } from "@game-tools/ui/segmented";
import { fieldCls } from "@game-tools/ui/field";
import { Switch } from "@game-tools/ui/switch";
import { HelpButton } from "@/shared/ui/help";
import {
  BarDivider,
  EmptyState,
  NotReady,
  ToolBar,
  ToolPage,
  UndoRedo,
} from "@/shared/ui/tool-page";
import { newChapter, removeEvent } from "./lib/actions";
import { GESTURES, READER_GESTURES } from "./lib/help";
import { visible } from "./lib/colors";
import { runChecks, type Check } from "./lib/checks";
import { allEvents, castOf, docDims } from "./lib/model";
import { isFiltered, pickedIn, pickPatch } from "./lib/dims";
import { nav, reveal } from "./lib/nav";
import { noteKey } from "./lib/reader";
import { NO_FOCUS, type GroupBy } from "./lib/types";
import { useTimeline } from "./state";
import { usePick } from "@/shared/lib/usePick";
import { Board } from "./components/Board";
import { ChecksButton } from "./components/Checks";
import { FindButton } from "./components/Find";
import { Inspector } from "./components/Inspector";
import { Reader } from "./components/Reader";
import { Sidebar } from "./components/Sidebar";
import { FormatBar } from "@/tools/notes/components/FormatBar";
import { UNKNOWN_COLOR } from "@/shared/lib/colors";
import { useGame } from "@/shared/lib/game";

export default function Timeline() {
  const s = usePick(
    useTimeline,
    "loc",
    "loaded",
    "doc",
    "selection",
    "reading",
    "read",
    "error",
    "notice",
    "conflicts",
    "zoom",
    "canUndo",
    "canRedo",
    "filter",
    "folded",
    "undo",
    "redo",
    "setZoom",
    "setFilter",
    "toggleFolded",
    "resolveConflict",
    "conflictVersions",
    "setError",
    "setNotice",
    "reload",
    "flush",
    "revert",
  );
  const { loc, loaded, doc, conflicts, zoom, canUndo, canRedo, reading } = s;

  useEffect(() => useTimeline.getState().init(), []);
  // the game's characters and colours join the roster (castOf); re-read whenever the timeline (re)loads
  const game = useGame((g) => g.manifest);
  useEffect(() => {
    if (loaded) void useGame.getState().fresh();
  }, [loaded, loc]);

  const st = useTimeline.getState;
  /** Only events: chapters, threads and characters are deleted from their panel, with a confirm. Not a bare
   *  Backspace: too easy to hit right after leaving a text field. Ctrl/Cmd+Backspace for keyboards without Delete. */
  const deleteSelected = () => {
    const sel = st().selection;
    if (sel?.kind !== "event") return false;
    removeEvent(sel.id);
  };
  useHotkeys({
    // in a field, its own undo
    "mod+z": { run: () => st().undo(), inFields: false },
    "mod+shift+z": { run: () => st().redo(), inFields: false },
    "mod+y": { run: () => st().redo(), inFields: false },
    escape: { inFields: true, run: escape },
    delete: deleteSelected,
    "mod+backspace": { run: deleteSelected, inFields: false },
  });

  const goToCheck = (c: Check) => {
    if (c.go === "thread-lanes") {
      s.read(null);
      return s.setFilter({ groupBy: "threads" });
    }
    if (c.target?.kind === "event") return reveal(c.target.id);
    if (c.target?.kind === "chapter") {
      const id = c.target.id;
      st().read(null);
      if (s.folded.has(id)) s.toggleFolded(id);
      setTimeout(() => nav.toChapter(id), 60);
    }
  };

  // the game's manifest also goes into the cast
  const checks = useMemoOn([doc, game], () =>
    runChecks(doc.chapters, castOf(doc.roster, []), doc.threads, doc.categories),
  );
  /** Worst problem per event, for the marks on cards. */
  const flagged = useMemo(() => {
    const m = new Map<string, Check["level"]>();
    for (const c of checks)
      if (c.target?.kind === "event" && c.level !== "info" && !m.has(c.target.id))
        m.set(c.target.id, c.level);
    return m;
  }, [checks]);
  const events = allEvents(doc.chapters).length;

  return (
    <ToolPage
      tool={TOOLS.timeline}
      data={s}
      sidebar={<Sidebar />}
      aside={<Inspector />}
      asideOpen={!!s.selection}
      bar={
        <>
          {reading ? (
            <ReaderBar checks={checks} onGo={goToCheck} />
          ) : (
            <ToolBar>
              <GroupSwitch />
              <BarDivider />
              <IconButton
                icon={Minus}
                size="sm"
                tooltipSide="bottom"
                label="Narrower columns"
                kbd="Ctrl+scroll"
                onClick={() => s.setZoom(zoom / 1.25)}
              />
              <IconButton
                icon={Plus}
                size="sm"
                tooltipSide="bottom"
                label="Wider columns"
                kbd="Ctrl+scroll"
                onClick={() => s.setZoom(zoom * 1.25)}
              />
              <BarDivider />
              <Button size="sm" onClick={newChapter} disabled={!loaded}>
                <SquarePlus className="h-4 w-4" />
                New chapter
              </Button>
              <span className="flex-1" />
              <span className="mr-2 hidden whitespace-nowrap font-talk text-xs text-taupe @5xl:inline">
                {doc.chapters.length} chapters · {events} events
              </span>
              <UndoRedo undo={s.undo} redo={s.redo} canUndo={canUndo} canRedo={canRedo} />
              {loaded && (
                <>
                  <BarDivider />
                  <FindButton />
                  <ChecksButton checks={checks} onGo={goToCheck} />
                </>
              )}
              <HelpButton
                items={GESTURES}
                intro={
                  <>
                    Chapters run left to right. Inside a chapter, events in the same{" "}
                    <b className="font-semibold text-paper">column</b> happen at the same time.{" "}
                    <b className="font-semibold text-paper">Threads</b> are storylines across
                    chapters; categories (places, clubs…) work the same way. Pick anything to edit
                    it on the right. Changes save on their own, except on GitHub: there, use Save to
                    GitHub.
                  </>
                }
              />
            </ToolBar>
          )}
          <AnimatePresence initial={false}>
            {!reading && isFiltered(s.filter) && (
              <m.div
                key="focus"
                className="shrink-0 overflow-hidden"
                transition={spring.smooth}
                initial={{ height: 0, opacity: 0 }}
                animate={{ height: "auto", opacity: 1 }}
                exit={{ height: 0, opacity: 0 }}
              >
                <FocusBar />
              </m.div>
            )}
          </AnimatePresence>
        </>
      }
      conflicts={conflicts.map((c) => ({
        key: c.path,
        label: c.label,
        deleted: c.theirs === null,
        versions: () => s.conflictVersions(c.path),
      }))}
      onResolve={s.resolveConflict}
    >
      <Main flagged={flagged} />
    </ToolPage>
  );
}

/** The toolbar while a thread or character is read as a page: back to the board, undo, find, checks. */
function ReaderBar({ checks, onGo }: { checks: Check[]; onGo: (c: Check) => void }) {
  const { read, readTab, setReadTab, undo, redo, canUndo, canRedo } = usePick(
    useTimeline,
    "read",
    "readTab",
    "setReadTab",
    "undo",
    "redo",
    "canUndo",
    "canRedo",
  );
  return (
    <ToolBar>
      <Button size="sm" variant="ghost" onClick={() => read(null)}>
        <ArrowLeft className="h-4 w-4" />
        Board
      </Button>
      <BarDivider />
      <Segmented
        label="Show"
        value={readTab}
        onChange={setReadTab}
        options={[
          { value: "events", label: "Events" },
          { value: "note", label: "Note" },
        ]}
      />
      {readTab === "note" && (
        <>
          <BarDivider />
          <FormatBar />
        </>
      )}
      <span className="flex-1" />
      <UndoRedo undo={undo} redo={redo} canUndo={canUndo} canRedo={canRedo} />
      <BarDivider />
      <FindButton />
      <ChecksButton checks={checks} onGo={onGo} />
      <HelpButton
        items={READER_GESTURES}
        intro={
          <>
            One thread or character as a page: its events in story order, or its note. Edit titles
            and notes right here; adding, moving and deleting events happen on the board.
          </>
        }
      />
    </ToolBar>
  );
}

/** The board, or a thread read as a page. */
function Main({ flagged }: { flagged: Map<string, Check["level"]> }) {
  const { loc, loaded, doc, reading } = usePick(useTimeline, "loc", "loaded", "doc", "reading");
  if (!loaded) return <NotReady loc={loc} />;
  if (reading) return <Reader key={noteKey(reading)} reading={reading} />;
  if (!doc.chapters.length)
    return (
      <EmptyState title="No chapters yet.">
        Start with <b>New chapter</b> at the top.
      </EmptyState>
    );
  return <Board flagged={flagged} />;
}

/** Esc leaves the field, else the selection, else the reader. The key still reaches popups. */
function escape(e: KeyboardEvent): false {
  const st = useTimeline.getState();
  if (isTyping(e.target)) (e.target as HTMLElement).blur();
  else if (st.selection) st.select(null);
  else if (st.reading) st.read(null);
  return false;
}

/** Lanes by character, by thread, by each category, or a single one. */
function GroupSwitch() {
  const { doc, filter, setFilter } = usePick(useTimeline, "doc", "filter", "setFilter");
  const groups: { id: GroupBy; label: string }[] = [
    { id: "chars", label: "Characters" },
    { id: "threads", label: "Threads" },
    ...doc.categories.map((c) => ({ id: `cat:${c.id}` as const, label: c.name })),
    { id: "none", label: "One lane" },
  ];
  // a category that's gone groups by characters (dims.ts groupOf)
  const current = groups.some((g) => g.id === filter.groupBy) ? filter.groupBy : "chars";
  return (
    <div
      role="radiogroup"
      aria-label="Lanes"
      className="flex items-center gap-0.5 rounded-md bg-ink-2 p-0.5"
    >
      <span className="hidden px-1.5 font-sans text-sm text-taupe @4xl:inline">Lanes</span>
      {groups.map((g) => {
        const on = current === g.id;
        return (
          <button
            key={g.id}
            role="radio"
            aria-checked={on}
            onClick={() => setFilter({ groupBy: g.id })}
            className={cn(
              "relative h-7 whitespace-nowrap rounded-md px-2 font-sans text-base transition-colors",
              on ? "text-paper" : "text-taupe hover:text-paper",
            )}
          >
            {on && (
              <m.span
                layoutId="lane-group"
                transition={spring.bouncy}
                className="absolute inset-0 rounded-md bg-ink-3"
              />
            )}
            <span className="relative">{g.label}</span>
          </button>
        );
      })}
    </div>
  );
}

/** Shown while focusing: what's picked, dim or hide the rest, save as a view. */
function FocusBar() {
  const { doc, filter, viewId, setFilter, edit } = usePick(
    useTimeline,
    "doc",
    "filter",
    "viewId",
    "setFilter",
    "edit",
  );
  const [open, setOpen] = useState(false);
  const [name, setName] = useState("");
  // while the bar closes, keep showing what was focused instead of an empty bar
  const last = useRef(filter);
  if (isFiltered(filter)) last.current = filter;
  const shown = last.current;
  const chips = docDims(doc).flatMap((dim) =>
    pickedIn(shown, dim.key).map((id) => {
      const it = dim.items.find((x) => x.id === id);
      return { key: dim.key, id, name: it?.name ?? id, color: it?.color ?? UNKNOWN_COLOR };
    }),
  );
  const view = doc.views.find((v) => v.id === viewId);
  const save = () => {
    const n = name.trim();
    if (!n) return;
    const id = uniqueId(
      n,
      doc.views.map((v) => v.id),
    );
    edit((d) => {
      d.views.push({ id, name: n, ...filter });
    });
    setFilter({}, id);
    setName("");
    setOpen(false);
  };
  return (
    <div className="flex flex-wrap items-center gap-x-3 gap-y-1 border-b border-ink-line/60 bg-ink-2/50 px-4 py-1.5">
      <span className="font-sans text-base text-taupe">{view ? view.name : "Focus"}</span>
      <div className="relative flex flex-wrap gap-1">
        <MotionList>
          {chips.map((c) => (
            <MotionItem as="span" key={`${c.key}:${c.id}`} className="flex">
              <Chip
                color={visible(c.color)}
                removeLabel={`Drop ${c.name}`}
                onRemove={() =>
                  setFilter(
                    pickPatch(
                      filter,
                      c.key,
                      pickedIn(filter, c.key).filter((x) => x !== c.id),
                    ),
                    null,
                  )
                }
              >
                {c.name}
              </Chip>
            </MotionItem>
          ))}
        </MotionList>
      </div>
      <label className="flex items-center gap-2 font-talk text-sm text-bone">
        <Switch checked={shown.hideOthers} onCheckedChange={(v) => setFilter({ hideOthers: v })} />
        Hide the rest
      </label>
      <span className="flex-1" />
      {!view && (
        <Popover
          open={open}
          onOpenChange={setOpen}
          align="end"
          className="w-72"
          trigger={
            <Button size="sm">
              <BookmarkPlus className="h-4 w-4" />
              Save as view
            </Button>
          }
        >
          <PopoverTitle>Save as view</PopoverTitle>
          <p className="mb-3 text-sm text-bone">Saves this focus for everyone.</p>
          <div className="flex items-center gap-2">
            <input
              autoFocus
              value={name}
              onChange={(e) => setName(e.target.value)}
              onKeyDown={(e) => e.key === "Enter" && save()}
              placeholder="Name"
              className={cn(fieldCls, "flex-1")}
            />
            <Button size="sm" variant="primary" onClick={save} disabled={!name.trim()}>
              Save
            </Button>
          </div>
        </Popover>
      )}
      <Button size="sm" variant="ghost" onClick={() => setFilter(NO_FOCUS, null)}>
        Show everything
      </Button>
    </div>
  );
}
