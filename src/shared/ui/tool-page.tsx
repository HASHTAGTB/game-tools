import {
  createContext,
  useCallback,
  useContext,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
  type CSSProperties,
  type ReactNode,
} from "react";
import {
  PanelLeftClose,
  PanelLeftOpen,
  PanelRightClose,
  PanelRightOpen,
  Redo2,
  Undo2,
} from "lucide-react";
import type { ToolInfo } from "@/app/tools";
import { useHotkeys } from "@/shared/lib/hotkeys";
import { modeOf } from "@/shared/lib/modes";
import { browserPrefs } from "@/shared/lib/toolState";
import { cn } from "@game-tools/ui/cn";
import { IconButton } from "@game-tools/ui/icon-button";
import type { Resolution } from "@/shared/lib/fileSync";
import type { Location } from "@/shared/lib/workspace";
import { FeedbackButton } from "./feedback";
import type { Find } from "@/shared/lib/finder";
import { FindPill } from "./finder";
import { HelpButton, type Help } from "./help";
import { SettingsButton } from "./settings";
import { ConflictBar, StatusToasts, type ConflictItem } from "./status";
import { ToolNav } from "./tool-nav";
import { WorkspaceLocation } from "./workspace-location";

/** What every tool's store has, for the page around it: where its data is, its messages, and reload / save / drop. */
export type ToolData = {
  loc: Location | null;
  error: string | null;
  notice: string | null;
  setError: (msg: null) => void;
  setNotice: (msg: null) => void;
  /** Reload from the data folder, then show `msg`. */
  reload: (msg: string) => Promise<void>;
  /** Write the in-memory edits out now. */
  flush: () => Promise<void>;
  /** Drop the in-memory edits: run `drop`, then reload without writing first. */
  revert: (drop: () => Promise<void>) => Promise<void>;
};

type Props = {
  tool: ToolInfo;
  data: ToolData;
  /** The sidebar's lists, between the tool's name and the data folder. Scrolls. */
  sidebar: ReactNode;
  /** The bar at the top of the page, by its parts: the page puts them in the same places in every tool. */
  bar: Bar;
  /** Files changed elsewhere while this tab had unsaved edits to them. */
  conflicts?: ConflictItem[];
  onResolve?: (key: string, keep: Resolution) => void;
  /** The right column (the tag browser, the Inspector, the preview). */
  aside?: ReactNode;
  /** Set it when the tool decides whether the right column shows (the timeline's Inspector, only while something is
   *  picked): it slides in and out on its own, with no collapse button. Left out, the reader collapses it. */
  asideOpen?: boolean;
  /** The right column's name, in its header row next to its collapse button ("Tags", "Preview"). */
  asideTitle?: ReactNode;
  /** The page itself, under the bar. */
  children: ReactNode;
};

/** Which side panels are collapsed, per tool: this browser only. */
const panelPrefs = browserPrefs(
  "tool-panels",
  (p) => p as Record<string, { left?: boolean; right?: boolean }>,
);

const NO_CONFLICTS: NonNullable<Props["conflicts"]> = [];

/** The frame every tool shares: the sidebar (tool name, lists, data folder) on the left, the top bar, the page and
 *  its messages in the middle, an optional column on the right. Both side columns collapse (as in Obsidian: the button
 *  is in the column while it's open and at that end of the top bar while it's closed; Ctrl+\ and Ctrl+Shift+\) and
 *  slide open and shut: the column's width moves, what's inside keeps its width
 *  and slides with the edge. Also Ctrl+S, which saves right away (where the mode saves to GitHub, the sidebar's Save to
 *  GitHub takes it, as a commit). */
export function ToolPage({
  tool,
  data,
  sidebar,
  bar,
  conflicts = NO_CONFLICTS,
  onResolve,
  aside,
  asideOpen,
  asideTitle,
  children,
}: Props) {
  const { panels, rightShown, rightCollapsible } = usePanels(
    tool.path,
    !!aside,
    asideOpen,
  );
  useHotkeys({ "mod+s": () => void data.flush() }, !modeOf(data.loc).engine);
  const cols = {
    "--l": panels.left ? "var(--lw)" : "0px",
    "--r": rightShown ? "var(--rw)" : "0px",
  } as CSSProperties;
  return (
    <PanelsCtx.Provider value={panels}>
      <div
        style={cols}
        className={cn(
          "relative grid h-screen bg-ink text-paper",
          "[--lw:240px] xl:[--lw:280px] [--rw:300px] lg:[--rw:340px] xl:[--rw:360px] 2xl:[--rw:400px]",
          "grid-cols-[var(--l)_minmax(0,1fr)_var(--r)] transition-[grid-template-columns] duration-300 ease-[cubic-bezier(.25,.8,.3,1)] motion-reduce:transition-none",
        )}
      >
        <aside
          inert={!panels.left}
          className="flex min-h-0 justify-end overflow-hidden"
        >
          <div className="flex min-h-0 w-(--lw) shrink-0 flex-col border-r border-ink-line/60">
            <ToolNav current={tool} lead={<PanelButton side="left" />} />
            <nav className="min-h-0 flex-1 overflow-y-auto pt-6 pb-4">
              {sidebar}
            </nav>
            <WorkspaceLocation data={data} />
          </div>
        </aside>

        <main className="@container relative flex min-h-0 flex-col">
          <TopBar {...bar} tool={tool.path} />
          {bar.below}
          <StatusToasts
            className="top-16"
            error={data.error}
            notice={data.notice}
            setError={data.setError}
            setNotice={data.setNotice}
          />
          {onResolve && <ConflictBar items={conflicts} onResolve={onResolve} />}
          {children}
        </main>

        <aside inert={!rightShown} className="flex min-h-0 overflow-hidden">
          <div className="flex min-h-0 w-(--rw) shrink-0 flex-col border-l border-ink-line/60">
            {rightCollapsible && <AsideHead title={asideTitle} />}
            {aside}
          </div>
        </aside>
      </div>
    </PanelsCtx.Provider>
  );
}

/** Which side columns are open (remembered per tool), their keys, and whether the right one shows: `hasAside`, and
 *  `asideOpen` when the tool decides it (no collapse button then). */
function usePanels(
  path: string,
  hasAside: boolean,
  asideOpen: boolean | undefined,
) {
  const [open, setOpen] = useState(() => ({
    left: true,
    right: true,
    ...panelPrefs.read()[path],
  }));
  const toggle = useCallback(
    (side: "left" | "right") =>
      setOpen((o) => {
        const next = { ...o, [side]: !o[side] };
        panelPrefs.write({ ...panelPrefs.read(), [path]: next });
        return next;
      }),
    [path],
  );
  const rightCollapsible = hasAside && asideOpen === undefined;
  const rightShown = hasAside && (asideOpen ?? open.right);
  const toggleRight = () => {
    if (rightCollapsible) toggle("right");
    else return false;
  };
  useHotkeys({
    "mod+\\": () => toggle("left"),
    "mod+shift+\\": toggleRight,
    "mod+shift+|": toggleRight,
  });
  const right = rightCollapsible ? open.right : null;
  const panels = useMemo<Panels>(
    () => ({ left: open.left, right, toggle }),
    [open.left, right, toggle],
  );
  return { panels, rightShown, rightCollapsible };
}

/** The right column's name and its collapse button. */
function AsideHead({ title }: { title: ReactNode }) {
  return (
    <div className="flex h-12 shrink-0 items-center gap-2 border-b border-ink-line/60 pl-5 pr-3">
      <span className="min-w-0 flex-1 truncate font-sans text-base text-taupe">
        {title}
      </span>
      <PanelButton side="right" />
    </div>
  );
}

/** Which side columns are open; `right` is null when the tool decides it (no button). */
type Panels = {
  left: boolean;
  right: boolean | null;
  toggle: (side: "left" | "right") => void;
};
const PanelsCtx = createContext<Panels | null>(null);

/** Collapses or opens a side column. ToolPage puts it in the column while it's open, and at that end of the top
 *  bar while it's closed (`BarOpener`). */
function PanelButton({
  side,
  show,
}: {
  side: "left" | "right";
  show?: boolean;
}) {
  const p = useContext(PanelsCtx);
  if (!p || (side === "left" ? p.left : p.right) === null) return null;
  const Icon =
    side === "left"
      ? show
        ? PanelLeftOpen
        : PanelLeftClose
      : show
        ? PanelRightOpen
        : PanelRightClose;
  return (
    <IconButton
      icon={Icon}
      size="sm"
      tooltipSide="bottom"
      onClick={() => p.toggle(side)}
      label={`${show ? "Show" : "Collapse"} the ${side === "left" ? "sidebar" : "side panel"}`}
      kbd={side === "left" ? "Ctrl+\\" : "Ctrl+Shift+\\"}
    />
  );
}

/** At an end of the top bar: the button that opens that side's column, only while it's collapsed. */
function BarOpener({ side }: { side: "left" | "right" }) {
  const p = useContext(PanelsCtx);
  if (!p || (side === "left" ? p.left : p.right) !== false) return null;
  return side === "left" ? (
    <span className="-ml-3 flex shrink-0 items-center">
      <PanelButton side="left" show />
      <BarDivider />
    </span>
  ) : (
    <span className="-mr-3 flex shrink-0 items-center">
      <BarDivider />
      <PanelButton side="right" show />
    </span>
  );
}

/** Undo and redo: the steps of the tool's own Ctrl+Z and Ctrl+Shift+Z, by mouse. */
export type Undo = {
  undo: () => void;
  redo: () => void;
  canUndo: boolean;
  canRedo: boolean;
};

/** The top bar's parts. Every tool's bar reads the same way, left to right:
 *
 *    what's open · how it's shown ········ [ Find… Ctrl K ] ········ status · undo redo · what to do with it · ⚙ ⚑ ?
 *
 *  Nothing else goes in it: actions on one item of a list are on its row (item-actions.tsx), on the list itself in
 *  the list's title, on the app (folder, saving, history) at the bottom of the sidebar. */
export type Bar = {
  /** What's open: its name or path (`BarTitle`). */
  title: ReactNode;
  /** How it's shown, right after the title: modes, lanes, zoom, the text formatting. */
  view?: ReactNode;
  /** A short status before the right-hand group: saved, counts. */
  status?: ReactNode;
  /** Null where the tool has no undo. */
  undo: Undo | null;
  /** What can be done with the open thing as a whole: copy, download, its history, checks. */
  actions?: ReactNode;
  help: Help;
  /** What the finder (Ctrl+K, the pill in the bar's middle) searches: finder.tsx. */
  find?: Find;
  /** A row under the bar (the timeline's focus). */
  below?: ReactNode;
};

/** The bar at the top of every page: 48px, a line under it. The page is a size container (`@container`), so a bar can
 *  hide extras by the page's width (`@5xl:inline`), which changes as the side columns open and close. Three columns:
 *  the title side and the buttons take what they need (the title truncates when there isn't enough), the finder's
 *  pill gets the space between them and narrows before anything else does. Inside that space it sits at the middle
 *  of the whole bar, and slides aside only as far as it must to keep clear of the sides (`useBarCentre`). */
function TopBar({
  title,
  view,
  status,
  undo,
  actions,
  help,
  find,
  tool,
}: Bar & { tool: string }) {
  const { bar, slot, pill } = useBarCentre();
  return (
    <div
      ref={bar}
      className="relative z-30 flex h-12 shrink-0 items-center gap-1 border-b border-ink-line/60 px-6"
    >
      <BarOpener side="left" />
      <div className="grid h-full min-w-0 flex-1 grid-cols-[minmax(0,max-content)_minmax(2rem,1fr)_max-content] items-center gap-3">
        <div className="flex h-full min-w-0 items-center gap-1">
          {title}
          {view && (
            <span className="flex shrink-0 items-center gap-1">
              {title && <BarDivider />}
              {view}
            </span>
          )}
        </div>
        <span ref={slot} className="flex min-w-0 justify-center">
          <span ref={pill} className="flex min-w-0 max-w-full justify-center">
            {find && <FindPill find={find} tool={tool} />}
          </span>
        </span>
        <span className="flex shrink-0 items-center justify-end gap-1">
          {status}
          {undo && <UndoRedo {...undo} />}
          {/* its rule is drawn by the group itself, so a group whose buttons all render nothing (no history yet)
              leaves no stray rule */}
          {actions && (
            <span
              className={cn(
                "flex shrink-0 items-center gap-1 empty:hidden",
                (status || undo) &&
                  "before:mx-1.5 before:h-4 before:w-px before:bg-ink-line before:content-['']",
              )}
            >
              {actions}
            </span>
          )}
          <BarDivider />
          <SettingsButton />
          <FeedbackButton />
          <HelpButton {...help} />
        </span>
      </div>
      <BarOpener side="right" />
    </div>
  );
}

/** Keeps the finder's pill at the middle of the bar (`bar`): the pill (`pill`) is centred in the free space
 *  between the two sides (`slot`), then moved toward the bar's middle as far as that space allows. Written straight
 *  to the style on every resize, so a resize doesn't re-render the bar. */
function useBarCentre() {
  const bar = useRef<HTMLDivElement>(null);
  const slot = useRef<HTMLSpanElement>(null);
  const pill = useRef<HTMLSpanElement>(null);
  useLayoutEffect(() => {
    const b = bar.current;
    const s = slot.current;
    const p = pill.current;
    if (!b || !s || !p) return;
    const place = () => {
      const br = b.getBoundingClientRect();
      const sr = s.getBoundingClientRect();
      const room = Math.max(0, (sr.width - p.offsetWidth) / 2);
      const off = br.left + br.width / 2 - (sr.left + sr.width / 2);
      const dx = Math.round(Math.max(-room, Math.min(room, off)));
      p.style.transform = dx ? `translateX(${dx}px)` : "";
    };
    const ro = new ResizeObserver(place);
    // the bar for the window and the side columns; the slot for what's on either side; the pill for its own width
    for (const el of [b, s, p]) ro.observe(el);
    return () => ro.disconnect();
  }, []);
  return { bar, slot, pill };
}

/** What's open, at the left of the top bar, as the page's title. `placeholder` stands in while nothing is open. */
export function BarTitle({
  children,
  placeholder,
}: {
  children?: ReactNode;
  placeholder?: string;
}) {
  return (
    <span className="flex min-w-0 items-center">
      {children ? (
        <span className="truncate font-sans text-lg text-paper">
          {children}
        </span>
      ) : (
        <span className="truncate pl-1 font-talk text-base text-taupe">
          {placeholder}
        </span>
      )}
    </span>
  );
}

/** Thin rule between groups of buttons in a bar. */
export const BarDivider = () => (
  <span aria-hidden className="mx-1.5 h-4 w-px shrink-0 bg-ink-line" />
);

/** Undo and redo, in the bar's right-hand group. Each tool keeps its own keys (Ctrl+Z, Ctrl+Shift+Z); these are
 *  the same steps by mouse. */
function UndoRedo({ undo, redo, canUndo, canRedo }: Undo) {
  return (
    <span className="flex shrink-0 items-center gap-1">
      <IconButton
        icon={Undo2}
        size="sm"
        tooltipSide="bottom"
        label="Undo"
        kbd="Ctrl+Z"
        onClick={undo}
        disabled={!canUndo}
      />
      <IconButton
        icon={Redo2}
        size="sm"
        tooltipSide="bottom"
        label="Redo"
        kbd="Ctrl+Shift+Z"
        onClick={redo}
        disabled={!canRedo}
      />
    </span>
  );
}

/** What an empty page says: a title and an optional hint under it. */
export function EmptyState({
  title,
  children,
  className,
}: {
  title: ReactNode;
  children?: ReactNode;
  className?: string;
}) {
  return (
    <div
      className={cn(
        "grid flex-1 place-items-center px-8 text-center",
        className,
      )}
    >
      <div className="max-w-md space-y-3">
        <p className="font-sans text-xl font-light text-bone">{title}</p>
        {children && (
          <div className="font-talk text-sm text-taupe">{children}</div>
        )}
      </div>
    </div>
  );
}

/** The page while the data isn't there yet: still loading, or no folder picked. */
export const NotReady = ({ loc }: { loc: Location | null }) => (
  <EmptyState
    title={
      loc && !loc.ready
        ? "Pick the story folder at the bottom left."
        : "Loading…"
    }
  />
);

/** An inline text button in a hint ("…or start a new note"). */
export function HintLink({
  onClick,
  children,
}: {
  onClick: () => void;
  children: ReactNode;
}) {
  return (
    <button
      className="text-caramel underline underline-offset-4"
      onClick={onClick}
    >
      {children}
    </button>
  );
}
