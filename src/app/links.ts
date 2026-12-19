import { crossLinks } from "@/shared/lib/crossLinks";
import { installSources } from "@/shared/lib/finder";
import { walkFiles } from "@/shared/lib/workspace";
import { indexFiles, resolve } from "@/shared/vault/links";
import { openerFor } from "./fileTools";
import { router } from "./router";
import { SOURCES } from "./search";
import { TOOLS } from "./tools";

/** [[Links]] between the tools: a note in Notes linking to a character, thread or entry of the Timeline, and a
 *  Timeline note linking to a note in the vault. The Timeline's code is only loaded when such a link is followed. */

/** Lets the tools follow links into each other (shared/lib/crossLinks.ts), and gives the finder what it searches. */
export function installCrossLinks() {
  installSources(SOURCES, [TOOLS.notes, TOOLS.scenes, TOOLS.timeline, TOOLS.promptBuilder]);
  crossLinks.timelinePage = openTimelinePage;
  crossLinks.vaultNote = openVaultNote;
  crossLinks.timelineNotes = relinkTimelineNotes;
  crossLinks.goTo = (path) => {
    if (router.state.location.pathname !== path) void router.navigate({ to: path as "/timeline" });
  };
}

/** A vault note was renamed or moved: its links in the Timeline's page notes go along (one undo step there). */
async function relinkTimelineNotes(fix: (text: string, path: string) => string | null) {
  const [{ useTimeline }, { notePath }] = await Promise.all([
    import("@/tools/timeline/state"),
    import("@/tools/timeline/lib/store"),
  ]);
  if (!useTimeline.getState().loaded) await useTimeline.getState().load();
  const st = useTimeline.getState();
  if (!st.loaded) return 0;
  let changed = 0;
  st.edit((d) => {
    for (const [key, text] of Object.entries(d.notes)) {
      const next = fix(text, notePath(key));
      if (next === null) continue;
      d.notes[key] = next;
      changed++;
    }
  });
  await st.flush();
  return changed;
}

/** Opens the Timeline page `target` names, on its Note tab. False if nothing in the timeline is called that. */
async function openTimelinePage(target: string): Promise<boolean> {
  const [{ useTimeline }, { docDims }, { pageNamed }] = await Promise.all([
    import("@/tools/timeline/state"),
    import("@/tools/timeline/lib/model"),
    import("@/tools/timeline/lib/links"),
  ]);
  const st = useTimeline.getState();
  if (!st.loaded) await st.load();
  const page = pageNamed(docDims(useTimeline.getState().doc), target);
  if (!page) return false;
  useTimeline.getState().read(page, "note");
  void router.navigate({ to: "/timeline" });
  return true;
}

/** Opens the vault note `target` names in Notes (as Obsidian would pick it). False if there's none. */
async function openVaultNote(target: string): Promise<boolean> {
  const name = target.replace(/[#^|].*$/, "").trim();
  if (!name) return false;
  const hit = resolve(name, "", indexFiles(await walkFiles()));
  const opener = hit && openerFor(hit);
  if (!opener) return false;
  opener.open();
  return true;
}
