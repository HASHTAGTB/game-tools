import type { GameLayout } from "./gameLayout";

/** What the game defines, read live from the Ren'Py project in the vault (gameFiles.ts). */

export type GameCharacter = {
  /** the variable in the script (`rin`) */
  id: string;
  /** what the name box shows ("Rin", "Mama") */
  name: string;
  /** name colour */
  color: string | null;
  /** textbox colour (POV characters) */
  box?: string;
  /** textbox pattern ("rin") */
  pattern?: string | null;
  /** the pattern's asset name in the game ("gui/patterns/rin_icon") */
  patternAsset?: string;
  /** the pattern tile made from the icon in the game's assets/ (a data URL), when this backend can read it */
  patternUrl?: string;
  /** has a narrator variant (`rin_n`), so the scene can be told from their point of view */
  pov: boolean;
  /** section in characters.rpy ("Main characters", "Satorus Familie") */
  group: string;
};

/** A group chat the phone declares. */
export type ChatGroup = { id: string; title: string; members: string[] };

/** Bumped whenever the shape changes: a copy cached in this browser by an older version is then ignored. */
export const MANIFEST_VERSION = 5;

export type Manifest = {
  version: typeof MANIFEST_VERSION;
  characters: GameCharacter[];
  /** false when renpy/game/assets/ is missing or empty: sprites, backgrounds and music are then unknown, not absent */
  media: boolean;
  /** tag → outfit → expressions ("rin" → "casual" → ["happy", "confused-blush", "happy arms-crossed"]) */
  sprites: Record<string, Record<string, string[]>>;
  /** sprite files whose names don't fit `tag_outfit_expression[_pose]` (see `parseSpriteName`) */
  spriteProblems: { file: string; message: string }[];
  backgrounds: string[];
  /** image name → its file in assets/ ("rin casual happy" → "images/char/rin/rin_casual_happy.webp") */
  imageFiles: Record<string, string>;
  music: string[];
  /** the tracks in audio/…/not_used/ (not in `music`; the music card lists them dimmed) */
  musicUnused: string[];
  /** track name → its file in assets/ ("casual" → "audio/bgm/casual.opus"), used and unused */
  audioFiles: Record<string, string>;
  transitions: string[];
  /** the game's own transitions (`define`s in core/transitions.rpy): name → what it's defined as ("Fade(1.5, 0, 0.5)") */
  transitionDefs: Record<string, string>;
  /** the `transform`s in core/transitions.rpy: a parameterised one's defaults (`params`), and the plain numbers its
   *  body sets (`props`: zoom, xalign, yalign, …) */
  positions: { name: string; params?: Record<string, number>; props?: Record<string, number> }[];
  /** where the game puts things on its screen (gameLayout.ts) */
  layout: GameLayout;
  labels: string[];
  /** the phone's group chats (features/phone/content/chats/chats.rpy); DMs need no declaration. null: the game has no
   *  chats.rpy, so which groups exist isn't known */
  chats: ChatGroup[] | null;
  /** photos for the phone (assets/features/photos/): name → file in assets/ ("incident_01" → "features/photos/incident/incident_01.webp") */
  photos: Record<string, string>;
};
