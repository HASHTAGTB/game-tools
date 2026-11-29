import type { EditorView } from "@codemirror/view";
import { lineIds } from "./editorState";
import { create } from "zustand";
import type { Box, Place } from "./blocks";
import type { Problem } from "./checks";
import type { Marks } from "./richtext";
import type { Script } from "./script";
import type { Stage } from "./stage";
import type { AssetImage } from "@/shared/lib/assetUrl";

/** What the scene editor shares between its parts: the CodeMirror view holding the file (visible in the source view,
 *  hidden behind the boxes otherwise), the parsed script and the line in focus (for the preview and the header),
 *  and what the box view has open. */

export type Caret = "start" | "end" | number;

/** What an open card's option shows in the preview while it's hovered. A background, sprite …: the stage with that
 *  option in, and images to use instead of reading the real file (asset path → a thumbnail), so hovering through a
 *  grid never downloads every full image. A transition: the card's line (1-based) played with it. */
export type Peek =
  | { stage: Partial<Stage>; images?: Record<string, AssetImage> }
  | { line: number; with: string };

/** The one popup the box view has open: the Add menu at a slot, who says a line, or one of a chat's popups. */
export type BoxMenu =
  | { kind: "add"; anchor: Element; place: Place; /** an empty box this replaces */ replace?: Box; level: boolean; chat: boolean }
  | { kind: "speaker"; anchor: Element; line: number; chat: boolean }
  | PhoneMenu;

/** A chat's popups (components/boxes/PhoneMenus.tsx). `line`: the message, reaction or chat head they're about.
 *  pick: the earlier message a reply (`reply`), a reaction (`react`) or a new reaction at `place` (`new`) points at.
 *  emoji: a reaction's emoji and who reacts (`new`: a new reaction to the message at `line`). */
export type PhoneMenu =
  | { kind: "pick"; anchor: Element; line: number; for: "reply" | "react" | "new"; place?: Place }
  | { kind: "emoji"; anchor: Element; line: number; new?: boolean }
  | { kind: "photos" | "typing" | "chat" | "date"; anchor: Element; line: number };

type SceneUi = {
  view: EditorView | null;
  script: Script | null;
  /** 1-based line in focus (the box you're in, or the cursor's line in the source view) */
  line: number;
  /** counts moves to another line (the preview restarts its text crawl on a change) */
  moved: number;
  /** the open scene's problems, from the last check */
  problems: Problem[];
  /** the scene the editor last loaded (its path): when it changes another scene opened, the box view starts again */
  opened: string | null;
  /** counts loads (another scene, this one reloaded or reverted): the whole script was replaced, so the boxes that
   *  were there just go, they don't crumple away one by one */
  loaded: number;

  /** where the caret goes once the boxes have been drawn again (after an edit that moved lines) */
  focus: { line: number; caret: Caret } | null;
  /** the stage card that's open for editing (its line's `lineIds` name, so it stays open when lines above move) */
  openCard: number | null;
  /** the tab each choice shows (by the choice line's `lineIds` name) */
  tabs: Record<number, number>;
  /** a line to scroll to and point at (from the checks list) */
  reveal: { line: number; at: number } | null;
  menu: BoxMenu | null;
  /** the box Enter just split off the one above (its first line's `lineIds` name): it peels out of it instead of
   *  dropping in */
  entering: number | null;
  /** boxes shown as Ren'Py though the editor could draw them (by their first line's `lineIds` name). Only for this
   *  session: the file doesn't say, and anything the editor can't draw is Ren'Py anyway. */
  rawIds: ReadonlySet<number>;
  /** the say box you're typing in, for the text tools in the top bar (null: none, the tools are dimmed) */
  typing: { el: HTMLElement; marks: Marks; commit: () => void } | null;
  /** the speed slider is open (the box keeps its place in `typing` while the slider has focus) */
  speedOpen: boolean;
  /** an open card's hovered option, shown in the preview instead of the line's stage (null: none) */
  peek: Peek | null;
  /** the Preview opened as the fullscreen visual editor: where it opened from (to morph out of it and back) */
  full: FullFrom | null;
};

/** The side Preview's stage and textbox on screen when the fullscreen view opened (page pixels), and the textbox's text
 *  size, so the fullscreen one can grow out of them. */
export type FullFrom = {
  /** `r`: the stage's corner radius */
  stage: { x: number; y: number; w: number; h: number; r: number };
  box: SideBox | null;
};

/** The side textbox's look in page pixels (measured from the DOM): its place, text place (`textX`/`textY` from the box's
 *  outer corner, inside its border and padding; `textW` its wrap width), font, size and line height, border and corner,
 *  text outline, pattern tile, and the name tab's place, size, line height, padding and corner. `tabTop`: the tab's
 *  bottom edge below the box's top (its overlap). Only the numbers are lengths. */
export type SideBox = {
  x: number; y: number; w: number; h: number; textX: number; textY: number; textW: number; font: string; weight: string;
  size: number; line: number; bw: number; br: number; stroke: number; tileW: number; tileH: number;
  tabX: number; tabTop: number; tabSize: number; tabLine: number; tabR: number; tabPadT: number; tabPadR: number; tabPadB: number; tabPadL: number;
};

/** What the box view has open or pending for the scene in it: none of it carries over to another scene. */
const perScene = (): Pick<SceneUi, "focus" | "openCard" | "tabs" | "reveal" | "menu" | "entering" | "rawIds" | "typing" | "speedOpen" | "peek" | "full"> => ({
  focus: null, openCard: null, tabs: {}, reveal: null, menu: null, entering: null, rawIds: new Set(), typing: null, speedOpen: false, peek: null, full: null,
});

export const useSceneUi = create<SceneUi>(() => ({
  view: null, script: null, line: 1, moved: 0, problems: [], opened: null, loaded: 0, ...perScene(),
}));

/** The editor loaded a scene (`path`): the box view starts over with it. */
export const sceneLoaded = (view: EditorView, script: Script, line: number, path: string | null) =>
  useSceneUi.setState(u => ({ ...perScene(), view, script, line, opened: path, loaded: u.loaded + 1 }));

/** The editor went away (another tool, no scene open). */
export const editorClosed = () => useSceneUi.setState({ ...perScene(), view: null, script: null, problems: [] });

export const focusLine = (line: number, caret: Caret = "end") => useSceneUi.setState({ focus: { line, caret } });
export const closeMenu = () => useSceneUi.setState({ menu: null });

/** Line `line`'s `lineIds` name: stays with the line when lines above it come or go. */
export const idAt = (view: EditorView, line: number) => view.state.field(lineIds)[line - 1];

/** Show the box starting at `line` as Ren'Py (`on`), or as the editor draws it again. */
export function markRaw(view: EditorView, line: number, on: boolean) {
  const id = view.state.field(lineIds)[line - 1];
  if (id === undefined) return;
  const was = useSceneUi.getState().rawIds;
  if (was.has(id) === on) return;
  const next = new Set(was);
  if (on) next.add(id); else next.delete(id);
  useSceneUi.setState({ rawIds: next });
}
export const isRaw = (view: EditorView, line: number) => useSceneUi.getState().rawIds.has(view.state.field(lineIds)[line - 1]);

let peekTimer: ReturnType<typeof setTimeout> | undefined;
/** Show `p` in the preview a moment from now (moving across a grid doesn't flash every option), or with null: show
 *  the line's own stage again, right away. */
export function peekAt(p: Peek | null) {
  clearTimeout(peekTimer);
  if (p) peekTimer = setTimeout(() => useSceneUi.setState({ peek: p }), 60);
  else if (useSceneUi.getState().peek) useSceneUi.setState({ peek: null });
}
// a card that closes (or another that opens) takes its peek with it
useSceneUi.subscribe((s, prev) => { if (s.openCard !== prev.openCard && s.peek) peekAt(null); });

/** Show line `line` (1-based) as if moved there in the script: the Preview plays what the lines passed over do. */
export const showLine = (line: number) => useSceneUi.setState(u => (u.line === line ? {} : { line, moved: u.moved + 1 }));

/** Put the script's cursor on `line` and point at it (the fullscreen view closing on the line it showed last). */
export function cursorTo(line: number, live: boolean) {
  const v = useSceneUi.getState().view;
  if (!v) return;
  const L = v.state.doc.line(Math.min(Math.max(1, line), v.state.doc.lines));
  v.dispatch({ selection: { anchor: L.from + L.length }, scrollIntoView: !live });
  if (live) useSceneUi.setState({ reveal: { line, at: Date.now() } });
  else v.focus();
}
