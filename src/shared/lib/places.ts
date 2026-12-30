/** Folders of the vault that belong to one tool. */

/** The dev notes, the Notes tool's folder (canon is in the Timeline). */
export const NOTES_DIR = "notes";

/** The Ren'Py project's game folder. */
export const GAME_DIR = "renpy/game";

/** The Play view's saves and settings, each person's own: `.ignored/` isn't part of the story's git. */
export const PLAY_DIR = ".ignored/play";

/** Satoru's games: one folder per game, with its code. */
export const MINIGAMES_DIR = `${GAME_DIR}/features/minigames`;

/** New scenes go here. */
export const NEW_SCENE_DIR = `${GAME_DIR}/scenes`;
/** Test and experimental scenes. */
export const DEV_SCENE_DIR = `${GAME_DIR}/dev`;

/** Where the scenes are: the Scenes tool edits the .rpy files in these folders. */
export const SCENE_DIRS = [NEW_SCENE_DIR, DEV_SCENE_DIR];
