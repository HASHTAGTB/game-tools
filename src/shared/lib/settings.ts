import { useEffect } from "react";
import { create } from "zustand";
import { signedInLogin } from "./feedback";
import { keyedFile } from "./keyedFile";
import { locationVersion, TOOLS_DIR } from "./workspace";

/** How the tools behave, set in the settings popup (top bar) for each person: `.game-tools/settings.json`,
 *  `{ version: 1, users: { <GitHub login>: Settings } }`. Without a sign-in (a folder alone) they go under `local`,
 *  and a login that has none of its own yet starts from those. */
type Settings = {
  /** a sprite whose outfit, expression or pose has no image: the tinted placeholder figure, or the closest look that
   *  exists, else the character's fallback sprite (picked in the show card) */
  missingSprites: "placeholder" | "fallback";
};

const DEFAULT_SETTINGS: Settings = { missingSprites: "placeholder" };
const LOCAL = "local";

const useSettingsFile = keyedFile<Partial<Settings>>(`${TOOLS_DIR}/settings.json`, "users");

/** Whose settings these are: the GitHub login, or null without one. Looked up once per location. */
const useWho = create<{ login: string | null; readFor: number }>()(() => ({
  login: null,
  readFor: -1,
}));
let askedWho = -1;
function ensureWho() {
  const at = locationVersion();
  if (useWho.getState().readFor === at || askedWho === at) return;
  askedWho = at;
  void signedInLogin().then((login) => useWho.setState({ login, readFor: at }));
}

/** The settings of whoever is working here, with the defaults filled in. */
export function useSettings(): Settings {
  useEffect(() => {
    useSettingsFile.ensure();
    ensureWho();
  });
  const login = useWho((s) => s.login);
  const own = useSettingsFile((s) => s.items[login ?? LOCAL] ?? s.items[LOCAL]);
  return { ...DEFAULT_SETTINGS, ...own };
}

/** The key the settings are saved under, for the popup to say whose they are. */
export const useSettingsOwner = () => useWho((s) => s.login);

export function setSetting<K extends keyof Settings>(key: K, value: Settings[K]) {
  const login = useWho.getState().login ?? LOCAL;
  const local = useSettingsFile.getState().items[LOCAL];
  return useSettingsFile.getState().save(login, (prev) => ({ ...(prev ?? local), [key]: value }));
}
