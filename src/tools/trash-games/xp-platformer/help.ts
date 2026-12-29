import { SEARCH_GESTURE, type Gesture } from "@/shared/ui/help";

export const GESTURES: Gesture[] = [
  ["[V]", "Show or hide the versions over the board"],
  ["Drag something up from below", "Put it into the level ([Shift]: several)"],
  [
    "Right-click",
    "Get Clippy under the pointer: what he can reach from there stays lit. Click puts him down",
  ],
  ["Click his shadow", "He jumps there, and you see it from there"],
  ["Drag a world's name below the board", "Another order, with everything in it"],
  ["[P]", "Play from Clippy, or from where the pointer is"],
  ["[P] or [Esc] while playing", "Back to building"],
  ["[R] · [B] while playing", "Again from where you started · to the boss"],
  ["Drag the blue dot on an X", "What it opens, or the file it uncovers"],
  ["Click · [Shift] click · drag on nothing", "Select one · more · an area"],
  ["Arrow keys", "Move by 3 px ([Shift]: 30)"],
  ["[Ctrl] [C] · [V] · [D]", "Copy · paste · duplicate"],
  ["[Del]", "Delete"],
  ["Scroll · [Ctrl] + scroll", "Along the level · zoom"],
  ["Middle button drag", "Move around"],
  SEARCH_GESTURE,
  ["[Ctrl] [Z] · [Ctrl] [Shift] [Z]", "Undo · redo"],
];
