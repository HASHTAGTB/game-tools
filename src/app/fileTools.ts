import { isUnder, withoutExt } from "@/shared/lib/paths";
import { GAME_DIR, SCENE_DIRS } from "@/shared/lib/places";
import { TOOLS_DIR, toolDir } from "@/shared/lib/workspace";
import { router } from "./router";
import { TOOLS, type ToolInfo } from "./tools";

/** Which tool a story file belongs to, and opening it there (the History popup). Null: no tool opens it (media,
 *  scripts, the game's other .rpy files, …). Paths are from the story folder's top. */

/** The Scenes tool's shared data (stage cards, pickers). */
const SCENE_DATA = new Set(
  ["backgrounds.json", "sprites.json", "sun.json", "needed.json"].map((n) => `${TOOLS_DIR}/${n}`),
);

export type Opener = { tool: ToolInfo; open: () => void };

export function openerFor(path: string): Opener | null {
  const go = (tool: ToolInfo, splat?: string) => ({
    tool,
    open: () =>
      void (splat === undefined
        ? router.navigate({ to: tool.path as "/timeline" })
        : // both file routes have the same shape
          router.navigate({ to: `${tool.path}/$` as "/notes/$", params: { _splat: splat } })),
  });
  if (path.endsWith(".rpy") && SCENE_DIRS.some((d) => isUnder(path, d)))
    return go(TOOLS.scenes, withoutExt(path.slice(GAME_DIR.length + 1)));
  if (path.endsWith(".md") && !path.split("/").some((p) => p.startsWith(".")))
    return go(TOOLS.notes, withoutExt(path));
  if (isUnder(path, toolDir("timeline")) || path === `${TOOLS_DIR}/characters.json`)
    return go(TOOLS.timeline);
  if (isUnder(path, toolDir("prompt-builder"))) return go(TOOLS.promptBuilder);
  if (SCENE_DATA.has(path)) return go(TOOLS.scenes);
  return null;
}
