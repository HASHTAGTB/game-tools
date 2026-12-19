import type { FinderFilter } from "@/shared/lib/finder";

/** Following a [[link]] into another tool: a vault note's link to a Timeline page, a Timeline note's link to a vault
 *  note. The app fills these in at start (app/links.ts), so the tools don't import the router (or each other). */
export const crossLinks = {
  /** Goes to a tool's page (`/timeline`), unless it's the one open. */
  goTo: (_path: string): void => {},
  /** The finder's Everywhere filter as seen from the tool at `path` (app/everywhere.ts). */
  everywhere: (_path: string): FinderFilter | null => null,
  /** Opens the Timeline page `name` names, on its Note tab. False if nothing in the timeline is called that. */
  timelinePage: (_name: string): Promise<boolean> => Promise.resolve(false),
  /** Opens the vault note `name` names in Notes. False if there's none. */
  vaultNote: (_name: string): Promise<boolean> => Promise.resolve(false),
  /** Runs `fix` (a note's text and path → its new text, or null) over the Timeline's page notes, after a note in
   *  the vault was renamed or moved. How many changed. */
  timelineNotes: (_fix: (text: string, path: string) => string | null): Promise<number> =>
    Promise.resolve(0),
};
