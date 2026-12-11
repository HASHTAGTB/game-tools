import type { Gesture } from "@/shared/ui/help";

/** What you can do on the board: shown in the empty Inspector and behind the toolbar's "?". */
export const GESTURES: Gesture[] = [
  ["Double-click a lane", "Add an event there"],
  ["Drag a card", "Move it to another column or lane"],
  ["Drag its right edge", "Make it last longer"],
  ["Drag its dot onto a card", "Draw an arrow"],
  ["Click a column label", "Name it: “Mo”, “after school”"],
  ["Click a name on the left", "Focus on that character or thread"],
  ["Its book icon", "Read that thread or character as a page"],
  ["[Ctrl] + scroll", "Wider or narrower columns"],
  ["[Ctrl] [K]", "Find an event"],
  ["[Ctrl] [Z] · [Ctrl] [Shift] [Z]", "Undo · redo"],
  ["[Del] or [Ctrl] [⌫]", "Delete the selected event"],
  ["[Esc]", "Leave a field, or deselect"],
];

/** What you can do in the reader (a thread or character read as a page). */
export const READER_GESTURES: Gesture[] = [
  ["Click a title or note", "Edit it"],
  ["[Enter] in a title", "Go on in its note"],
  ["Hover an event", "Take it out of the thread, or show it on the board"],
  ["Click a name on the left", "Read that one instead"],
  ["[Ctrl] [Z] · [Ctrl] [Shift] [Z]", "Undo · redo"],
  ["[Esc]", "Leave a field, or go back to the board"],
];
