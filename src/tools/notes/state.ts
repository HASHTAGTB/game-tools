import { crossLinks } from "@/shared/lib/crossLinks";
import { NOTES_DIR } from "@/shared/lib/places";
import { VIEW_KEYS } from "@/shared/vault/finder";
import { createVaultStore } from "@/shared/vault/store";

export type { ViewMode } from "@/shared/vault/store";

/** The dev notes: the vault's `notes/` folder. Canon (characters, places, …) lives in the Timeline, and a [[link]] to
 *  it opens there; the vault's top files (CLAUDE.md, Dashboard.md) stay out of the tool. */
export const useNotes = createVaultStore({
  prefsKey: VIEW_KEYS.notes,
  root: NOTES_DIR,
  noun: "note",
  // canon lives in the Timeline: [[Rin Takeda]] opens her page there
  followUnknown: (name) => crossLinks.timelinePage(name),
  // and its notes link to these: a rename here fixes them there
  relinkElsewhere: (fix) => crossLinks.timelineNotes(fix),
});
