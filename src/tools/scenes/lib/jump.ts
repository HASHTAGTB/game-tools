import { whenOpen } from "@/shared/vault/jump";
import { useScenes } from "../state";
import { cursorTo, useSceneUi } from "./ui";

/** A finder hit on line `line` (from 1) of the scene at `path`: once the scene is open, its box is pointed at (the
 *  source view: the cursor goes to the line). */
export function jumpToLine(path: string, line: number) {
  whenOpen(
    path,
    () => cursorTo(line, useScenes.getState().mode !== "source"),
    () => useSceneUi.getState().opened === path,
  );
}
