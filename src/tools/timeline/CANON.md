# Timeline owns all canon (build plan)

Decided with the user on 2026-12-18. Goal: one source of truth. Status: done (2026-12-18). Everything that is canon lives in the Timeline;
the Notes tool only shows the dev notes.

## Status

- **Step 1 done (2026-12-18): notes + tabs.** `doc.notes` (key `characters/<id>` / `threads/<id>` →
  Markdown) goes through the same fileSync as the chapters (save, undo, conflicts, GitHub staging, reload from disk);
  an emptied note's file is deleted. Events/Note `Segmented` in `ReaderBar` (+ the Notes `FormatBar` on the Note
  tab), `readTab` in state (a Read opens on the last tab used, kept in the view prefs; links open the Note tab).
  `components/NoteEditor.tsx` = the Notes editor setup, moved to `notes/lib/markdown.ts` so both use it;
  `flowEditorTheme` (grows in the page) next to `editorTheme`. Thread `notes` field + subtitle + Inspector field
  removed; Inspector has a "Note" button; deleting a thread deletes its note (a removed character keeps it).
  `[[links]]` in notes: simple name / first-name match → that page's Note tab (aliases come in step 3).
  The 4 existing thread `notes` were moved to `notes/threads/*.md` in the real vault (as is).
  Tried in headless Chrome on a vault copy: typing, link, toolbar undo, outside change, emptying, Notes unchanged.
- **Step 2 done (2026-12-18): categories.** `categories.json` (`{ id, name, items: Thread[] }`, ids
  `characters`/`threads` reserved), events get `cats: { <catId>: [itemIds] }` (only when non-empty), filters/views
  get `cats` (views.json only writes it when non-empty), `groupBy` can be `cat:<id>`. Everything generic goes through
  `lib/dims.ts` (idsOf/setIds, pickedIn/pickPatch/togglePick, matches, laneDefs via `groupOf`), `docDims(doc)` in
  model.ts. Sidebar: one `DimSection` for characters, threads and each category (+ "New category" field above
  Chapters, pencil on the category title). Inspector: one picker per category on events, `ItemPanel`,
  `CategoryPanel` (delete = from events, notes, views). Reader: `{ kind: "item", cat, id }` pages, kicker = category
  name, note in `notes/<catId>/<itemId>.md`. Checks: entries used but missing. Tried on a vault copy: create,
  tag, lanes, focus, page, note, link, add on a lane, delete; character/thread lanes give the same card counts.
- **Step 3 done (2026-12-18): links.** `aliases?: string[]` on roster characters, threads and category entries
  ("Also called", comma-separated, in their Inspector panels). `lib/links.ts` `pageNamed(dims, target)`: name or
  alias (any case), else a character whose name is the first word. Timeline notes: page, else a vault note.
  Notes: a link that matches no file asks the Timeline (`followUnknown` on the vault store) and opens that page's
  Note tab. History popup opens `.game-tools/timeline/notes/**.md` on their page. Cross-tool calls go through
  `shared/lib/crossLinks.ts`, filled in by `app/links.ts` (`installCrossLinks` in main.tsx), so no import cycles.
- Step 4 answers (2026-12-18): categories "Orte" + "Clubs"; "Satoru & Kaishi" gets the 3 ticked events below.
- **Step 4 code done, vault not yet migrated (2026-12-18):** Notes root = `NOTES_DIR` ("notes", shared/lib/places.ts),
  History opener maps `notes/…` paths, prompt-builder `CANON/01_Characters` legacy dir dropped, comments/README
  updated. Migration = `migrate_canon.py` + `update_claude_md.py` (session scratchpad; tried on a vault copy, result
  checked byte for byte). Run on ~/doc/VN on 2026-12-18 with the user's OK (result identical to the tested copy). **All four steps done.**

## What was picked

- **Storage:** Markdown files in `.game-tools/timeline/notes/` (not JSON fields, not a visible folder). Tables,
  headings and `[[links]]` stay byte-for-byte. Obsidian can no longer see canon; that's accepted.
  - `notes/characters/<charId>.md`, `notes/threads/<threadId>.md`, `notes/<categoryId>/<itemId>.md`
- **Tabs on every reader page** (character, thread, category item): **Events** (today's page, opens first) and
  **Note** (the Markdown note, edited with the Notes tool's editor: CodeMirror, Live Preview, tables).
- **Thread `notes` field goes away:** its text becomes the start of the thread's note file, as is. The subtitle
  under the title card is removed.
- **Custom categories** (sidebar section above Chapters, e.g. "Orte", "Clubs"): each item behaves exactly like a
  thread: colour, note, tagged on events, focus/dim/hide, saved in views, reader page with both tabs.
  - Inspector: **one picker per category** (an "Orte" row, a "Clubs" row next to Threads), any number of items.
  - Lane switch: **one mode per category**: Characters / Threads / Orte / Clubs / One lane.
  - Categories can be created, renamed, deleted in the tool (like threads).
- **Characters:** flat list (no Main/Supporting split). Add **Jimmy** and **Iori Katō** to the roster.
- **Links:** `[[Rin Takeda]]`, `[[Sakura Gakuen]]` etc. keep their text and open the page in the Timeline, in the
  notes and in the Timeline's own notes. Matched by full name plus aliases (old file names such as
  "Rumina Shinohara (Cousine)", "Hirakata (Hometown)"). The roster needs a full-name/alias field for this.
  Obsidian shows them as broken; accepted.
- **Relationship file** `Satoru - Kaishi.md` → new thread **"Satoru & Kaishi"** (like "Rin & Minako",
  "Kaishi & Mei"), the file's text as its note. Tags: proposed below, the user confirms before anything is written.
- **Cleanup:** delete `CANON/` (git keeps history). Rename `DEV/` → `notes/`; the Notes tool opens `notes/` as its
  root, root files (Dashboard.md, INTENTIONEN.md, CLAUDE.md) are hidden from the tool but stay on disk.

## Moves

| From (CANON/)                                           | To                                                          |
| ------------------------------------------------------- | ----------------------------------------------------------- |
| `01_Characters/01_Main/*.md`, `02_Supporting/*.md` (16) | `notes/characters/<id>.md` (front matter `tags:` dropped)   |
| `02_World/01_Locations/*.md` (2)                        | category "Orte": Sakura Gakuen, Hirakata                    |
| `02_World/02_Clubs/*.md` (3)                            | category "Clubs": Fußball Club, Informatik Club, Kunst Club |
| `01_Characters/03_Relationships/Satoru - Kaishi.md`     | thread "Satoru & Kaishi"                                    |

Category names ("Orte"/"Clubs") are placeholders until the user names them.

## Proposed tags for "Satoru & Kaishi" (not applied yet)

Events with both of them:

- [x] Frühe Kindheit: Satoru & Kaishi lernen sich kennen (Kaishi ~4 J.)
- [x] Woche 1: Klassenlistencheck: beide in Klasse D
- [x] Auflösung: Satoru hilft Kaishi aktiv dabei, Mei Kawakami näher zu kommen
- [ ] Prolog: Satoru erzählt Rin & Kaishi von der Party … (more about "Sozialer werden")
- [ ] Parallele Krisen: Freunde intervenieren gemeinsam gegen die Mobber (group event, "Timos Mobbing")

## Things to update elsewhere

- `src/shared/vault/*` (tree root, url.ts example paths), `src/app/router.tsx` comment, `shared/lib/diff/files.ts`
  (file names for people: new `.game-tools/timeline/notes/…` paths should read "Rin · Character" etc.),
  History/Changes popups open those files in the Timeline.
- prompt-builder `LEGACY_DIRS` (`CANON/01_Characters`): only a one-time move source, can go.
- Vault `CLAUDE.md`: describes `CANON/` and `DEV/`; rewrite for the new layout (Timeline = canon).
- `DEV/01_Ideas/Konflikte.md` already has a dead `RESTRUCTURED/CANON/...` link; leave it.

## Open

- Tag/category naming in the UI, colours for the new category items and the new thread.
- Test on a vault copy (golden harness + CDP smoke, see refactor-testing memory) before touching `~/doc/VN`.
