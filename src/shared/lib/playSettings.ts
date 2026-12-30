import { create } from "zustand";
import { browserPrefs } from "./toolState";

/** The Play view's settings (settings popup). They're about this computer, so they stay in this browser instead of going
 *  into the settings file with the person's others. */
type PlaySettings = {
  /** How many minutes a closed view keeps its game; null: as long as the app is open. It takes about 500 MB of memory,
   *  and starting it again about a second. */
  keep: number | null;
  /** The most the game's pictures may take, in MB of graphics memory. */
  cache: number;
};

export const KEEP_CHOICES = [1, 5, 30, null];
export const CACHE_CHOICES = [200, 400, 1024, 2048, 4096];
/** The cache is Ren'Py's own default. */
const DEFAULTS: PlaySettings = { keep: 5, cache: 400 };

const prefs = browserPrefs<PlaySettings>("game-tools-play", (raw) => ({
  keep: KEEP_CHOICES.find((k) => k === raw.keep) ?? (raw.keep === null ? null : DEFAULTS.keep),
  cache: CACHE_CHOICES.find((c) => c === raw.cache) ?? DEFAULTS.cache,
}));

export const usePlaySettings = create<PlaySettings>()(() => prefs.read());
usePlaySettings.subscribe((s) => prefs.write(s));
