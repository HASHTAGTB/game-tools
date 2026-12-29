import { isUnder, withoutExt } from "@/shared/lib/paths";
import { GAME_DIR, MINIGAMES_DIR, NOTES_DIR, SCENE_DIRS } from "@/shared/lib/places";
import { TOOLS_DIR, toolDir } from "@/shared/lib/workspace";
import { router } from "./router";
import { TOOLS, type ToolInfo } from "./tools";

/** Which tool a story file belongs to, and opening it there (the History popup). Null: no tool opens it (media,
 *  scripts, the game's other .rpy files, …). Paths are from the story folder's top. */

/** The Scenes tool's shared data (stage cards, pickers). */
const SCENE_DATA = new Set(
  ["backgrounds.json", "sprites.json", "sun.json", "needed.json"].map((n) => `${TOOLS_DIR}/${n}`),
);

/** A level of the XP Platformer: version and number. */
const XP_LEVEL = new RegExp(`^${MINIGAMES_DIR}/xp_platformer/level/([^/]+/\\d+)\\.json$`);

export type Opener = { tool: ToolInfo; open: () => void };

/** A Timeline page's note (`.game-tools/timeline/notes/characters/rin.md` → "characters/rin"), or null. */
function timelineNoteKey(path: string) {
  const dir = `${toolDir("timeline")}/notes/`;
  return path.startsWith(dir) && path.endsWith(".md")
    ? path.slice(dir.length, -".md".length)
    : null;
}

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
  if (path.endsWith(".md") && isUnder(path, NOTES_DIR))
    return go(TOOLS.notes, withoutExt(path.slice(NOTES_DIR.length + 1)));
  const note = timelineNoteKey(path);
  if (note !== null)
    return {
      tool: TOOLS.timeline,
      open: () =>
        void import("@/tools/timeline/state").then(async ({ useTimeline }) => {
          const { readingOfNoteKey } = await import("@/tools/timeline/lib/reader");
          useTimeline.getState().read(readingOfNoteKey(note), "note");
          void router.navigate({ to: "/timeline" });
        }),
    };
  const xpLevel = XP_LEVEL.exec(path)?.[1];
  if (xpLevel)
    return {
      tool: TOOLS.trashGames,
      open: () =>
        void import("@/tools/trash-games/state").then(({ useTrash }) => {
          useTrash.getState().open(xpLevel);
          void router.navigate({ to: "/trash-games" });
        }),
    };
  if (isUnder(path, toolDir("timeline")) || path === `${TOOLS_DIR}/characters.json`)
    return go(TOOLS.timeline);
  if (isUnder(path, toolDir("prompt-builder"))) return go(TOOLS.promptBuilder);
  if (SCENE_DATA.has(path)) return go(TOOLS.scenes);
  return null;
}
