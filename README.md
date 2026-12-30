# game-tools

Browser app (React + Base UI + Motion + Tailwind, served by Vite) with tools for the visual novel:

- **Prompt Builder**: build Danbooru-tag character prompts. Pick a variation per category, switch extras on or off, and copy the finished prompt into any UI.
- **Timeline**: the story's chronology. Chapters of ordered columns, events on character or thread lanes, storylines (threads), saved views and arrows between events.
- **Notes**: the vault's Markdown notes (all but the scenes) in a CodeMirror editor with Obsidian-style Live Preview.
- **Trash Games**: a level editor for the games Satoru codes in the story, with the real game running in it to try a level out. So far one game, the XP Platformer.
- **Scenes**: the vault's scene files as a screenplay (boxes for lines, stage cards, choices, chats), saved as the Ren'Py the game runs.

```
pnpm install
pnpm dev              # → http://localhost:7871
pnpm typecheck
```

The Vite server also runs a small file API (`server/api.ts`), so tool data is saved as plain JSON files on disk.

## Code layout

```
src/app/        router (TanStack Router, hash URLs) and the tool list (tools.ts)
src/shared/     helpers every tool uses, and the app's own UI (tool page, data folder, sync, login)
packages/ui/    the UI kit and theme (@game-tools/ui)
src/tools/<id>/ one folder per tool: its page, components, lib and Zustand store (state.ts)
server/         local file API, only in `pnpm dev`
```

To add a tool, add it to `TOOLS` in `src/app/tools.ts` and give it a `toolRoute(...)` in `src/app/router.tsx`. Each tool's code is loaded only when it's opened. Mark a tool `needsServer` if it can't work on GitHub Pages; it then shows a notice there instead.

Storage: tools read and write through `src/shared/lib/workspace.ts` (`readJson`, `writeJson`, `listFiles`, …) with paths relative to the data folder, and keep their own files under `toolDir("<tool>")` (`.game-tools/<tool>/`). The data folder panel is `WorkspaceLocation` in `src/shared/ui/`.

Keeping a tool's data and its files in step:

- `src/shared/lib/fileSync.ts` (`createFileSync`): for data that is a set of JSON files (Timeline, Prompt Builder). The tool says what its data is as files (`files`) and how one file's text goes into it (`applyFile`, a pure function); fileSync writes what changed, deletes what went, picks up files changed elsewhere every few seconds and turns changes on both sides into conflicts (`ConflictBar` in `src/shared/ui/status.tsx`). `writeIfUnchanged` there is the one "write unless someone else changed it" check (the vault store uses it too).
- `src/shared/vault/store.ts` (`createVaultStore`): one open Markdown file at a time plus the folder tree (Notes, Scenes); `useDocEditor` is the CodeMirror editor both use and `VaultToolPage` the page around it.
- `src/shared/lib/toolState.ts`: the plumbing every store shares (one write at a time, notices that go away, settings for this browser, saving when the tab is hidden). `usePick` (`src/shared/lib/usePick.ts`) picks a few fields of a store so a component doesn't draw again on every change.
- Paths in the data folder: `src/shared/lib/paths.ts` (`joinPath`, `parentOf`, `fileName`, `stem`, `isUnder`…); the vault's tool folders (game, scenes) are in `src/shared/lib/places.ts`.
- Backends just read and write: callers ask for as many files as they need at once (`Promise.all`). The GitHub backend keeps its own requests to a few at a time.

UI kit (`packages/ui/`, imported as `@game-tools/ui/<file>`, e.g. `@game-tools/ui/button`; keep it free of the tools' own code): `Section` (title over a colored rule, actions that appear on hover), `IconButton` (icon only, so it always takes a `label` for its tooltip), `Tooltip`, `Popover`, `Confirm`, `Switch`, `CollapsiblePanel`, `SearchField` and `Toasts`, plus `Segmented`, `Select`, `Slider`, `Field`, `Chip`, `Menu` and `Problems`; `cn` (class names) is `@game-tools/ui/cn`.

Animation: the map at the top of `packages/ui/src/motion.ts` says which shared piece moves what (lists: `MotionList`/`MotionItem`, popups: `Popover`/`bloomCls`, something opening or switching: `useMorph`, editor text: `flair.ts`). Tools use those, never their own animations. Import `m` and `AnimatePresence` from `@game-tools/ui/motion` (not `motion.*` from `motion/react`; the app runs LazyMotion in strict mode and loads Motion's features in their own chunk). Simple hover and color changes stay CSS transitions.

The theme colors are CSS variables (`--color-caramel` etc., see `@theme` in `packages/ui/src/theme.css`, with the fonts in `packages/ui/fonts/`), so canvas code can read them too. `src/index.css` imports the theme and adds the tools' own styles.

## Data folder

All tools share one data folder, normally the story vault. Each tool keeps its files in the vault's `.game-tools/<tool>/` folder: Obsidian hides dot-folders, but git syncs it like everything else. The Prompt Builder stores one `<id>.json` per character in `.game-tools/prompt-builder/`, saved automatically. (Older versions kept them in the folder's top; the first load moves them over.)

With `pnpm dev`, change the folder under **Data folder** at the bottom left: type a path or click **Browse…** to pick one in your system's folder dialog (zenity or kdialog on Linux). The setting lives in `config.json` (`root`; `GAME_TOOLS_CONFIG=<file>` points a second server at another config). The default is `./characters`. ⟳ reloads from disk (e.g. after `git pull`).

## GitHub Pages

`.github/workflows/pages.yml` builds a static version on every push to `main` and publishes it to `https://<user>.github.io/<repo>/`. That version has no file API, so it starts on a login screen (`src/shared/ui/login.tsx`) with three choices:

- **This computer + GitHub**: a git clone of the game (`HASHTAGTB/game`, branch `main`, fixed in `REPO` in `src/shared/lib/githubApi.ts`) plus a GitHub sign-in. The tools write into the folder; **Get updates** pulls and **Save to GitHub** (Ctrl+S) commits and pushes, media through Git LFS, all in the browser (isomorphic-git on the folder's real `.git`, so git and GitHub Desktop keep working on it). Saving first takes GitHub's newest commit and puts your changes on top, so history stays a straight line; files changed on both sides open the merge view first. Needs the git proxy (`proxy/README.md`, a free Cloudflare Worker; `pnpm dev`/`pnpm start` have it built in). Each media file pushed must be under 100 MB. Code: `src/shared/lib/git/`.
- **This computer**: a folder, nothing else. The tools read and write it; syncing it is up to you.
- **GitHub only**: the repository through GitHub's API, from any browser and any machine. Nothing is pushed on its own: edits wait in the browser (they survive reloads and going offline) until **Save to GitHub** or Ctrl+S pushes them as one commit. Changes others push show up within ~15 s (or click ⟳). Media (Git LFS) comes through the same git proxy, so images need it here too. Code: `src/shared/lib/github.ts`; what differs between the modes is all in `src/shared/lib/modes.ts`.

The folder modes need Chrome, Edge or another Chromium browser; after a browser restart, **Continue with …** (or **Allow folder access**) once. **Sign in with GitHub** opens GitHub's own sign-in page (passkeys, 2FA) once the proxy has the GitHub App set up (`proxy/README.md`); the token it gives lasts 8 hours and renews itself for about 6 months. Without the App, or with **Paste a token instead**: make a [fine-grained token](https://github.com/settings/personal-access-tokens/new) for only that repository with **Contents: Read and write**. Fine-grained tokens only reach repositories of your own account (or an organization you're in), so if GitHub doesn't offer `HASHTAGTB` as the owner, use a [classic token](https://github.com/settings/tokens/new?scopes=repo&description=game-tools) with the `repo` scope instead. The token stays in that browser; **Sign out of GitHub** (under **Data folder**) on shared computers. **Switch…** there goes back to the login screen.

**Export** downloads a character as `<id>.json`. **Import** reads such files (or old all-in-one exports); a character with the same id is replaced.

Build the static version locally with `VITE_STATIC=1 BASE=/<repo>/ pnpm build`.

## Timeline

Files (in the data folder):

```
.game-tools/characters.json                 the cast, shared by all tools: id, name, color
.game-tools/timeline/chapters/<id>.json     one chapter: name, order, "when" label, column labels, its events
.game-tools/timeline/threads.json           storylines that run across chapters: id, name, color, notes
.game-tools/timeline/views.json             saved views (focus + lane grouping), shared by everyone
```

One file per chapter keeps git merges small when several people edit at once. The tool saves on its own, looks for changes on disk every few seconds (e.g. after a git pull) and reloads them. If you had unsaved changes in the same file it asks: **Load theirs** or **Keep mine**.

**Model.** Time is order, not maths. **Chapters** are stretches of story time, left to right (moving one only renumbers its `order`). Each chapter is a row of **columns**; events in the same column happen at the same time, and an event can span several. Dates are only labels: the chapter's `when` ("07. – 11.04.2025") and the column labels ("Mo", "after school"). An **event** has a title, an optional note, the characters who do something important in it (it shows on each of their lanes), its threads, and arrows (`links`) to other events in any chapter. **Threads** are storylines across chapters ("Love", "Kaishis Zerfall").

**Lanes and focus.** The lanes are grouped by character, by thread, or form a single lane (toolbar). Clicking characters and threads in the sidebar focuses on them: everything else is dimmed, or hidden with **Hide the rest** (then empty columns and chapters fold away). **Save as view** stores the focus for everyone; views are listed at the top of the sidebar. The current focus, zoom and folded chapters are remembered per browser only.

**Using it.** Double-click a lane to add an event (it gets that lane's character or thread, plus whatever is focused). Drag an event to another column or lane, its right edge to make it span more columns, its dot onto another event to draw an arrow. Click a column label to rename it; hover it to insert a column after it or remove it while empty. Ctrl+scroll changes the column width, Ctrl+Z / Ctrl+Shift+Z undo and redo, Del deletes the selected event.

**Checks** (toolbar): arrows to deleted events, untitled events, events without characters, unknown character or thread ids, threads without events.

## Trash Games

A version of the game has one or more levels. Every level is a file, `renpy/game/features/minigames/xp_platformer/level/<version>/<nr>.json`, and there are none in the code. A level without a file of its own is the one of the version before; the first change to it here makes its file, so earlier versions stay as they are.

**The overview** above the board (`Overview.tsx`) has every version in a row, in the order of the story. A line joins the versions that use the same levels; it's dashed under a version that has only some of them from the one before. If the open version can have several levels, they get a row of their own with the boss of each: a filled one is its own level, a dashed outline means it's the same as another version's. **+** adds one more. The title in the top bar (or **V**) shows and hides the overview. Clicking the open level again shows its boss and length, and there it can be moved, deleted, or given back to the version before. How many levels such a version has, and the boss in each, is in `level/bosse.json`.

**Right-click** gets Clippy under the pointer, a click puts him down. What he reaches from exactly there with one move (jump, off the X, explosion, ride, upside down) stays lit. A line marks every stretch he can come down on (or hang under). Pointing at one of them shows the way, and clicking his shadow makes him jump there. `Sicht` in `editor.py` works it out with the game's own numbers.

**Moving things** never changes the distances between them by accident (`moves.ts`): a selection stops at an edge as a whole, and from the version `starr` on, where the fight locks Clippy into the boss room (`Starrregeln`), a window is in it or in front of it, never half in. A level gets shorter only up to the last thing in front of the boss room; move or delete that first.

**The strip below the board** (`Strip.tsx`) is the whole level, true to scale, and what the board shows is lit: click anywhere to go there. The worlds are on it by name: drag a name to another place and everything in that world moves along, take one out, or add one in front of the boss (`worlds.ts`).

Which versions there are, where a boss wakes up, and what a version can have (its list `kann`) is the game's code, and the editor only offers that.

**The game itself is the source of everything.** `src/tools/trash-games/xp-platformer/editor.py` runs in the browser (Pyodide) next to the game's `spiel/*.rpy` files, read from the vault: versions, window sizes, pictures, jumps, checks and the playable test all come from that code, and the levels go through the game's own loader (`spiel/27_level_dateien.rpy`) (`game.ts` is the bridge, `draw.ts` draws what `spiel.malen()` returns). When the game changes, the tool changes with it; the code is read again before each test. `editor.py` is plain Python, so it can be tried without a browser.

Pyodide is a dev dependency: `server/pyodide.ts` serves its files at `<base>pyodide/` and copies them into the build (13 MB, only downloaded when the tool is opened).

Another game gets its own folder in `src/tools/trash-games/` and a row under **Games** in the sidebar.

## Play

The ▷ in every top bar runs the real game over the app: in Scenes from the cursor's line (with edits that aren't saved yet), elsewhere from the main menu. Esc closes it, and Scenes puts the cursor on the line the game was at. The view flies out of the ▷ and shows the game's first picture right away, a little dark, until the game itself is there: in Scenes the tool draws it (`StartStill`), for the main menu it's a picture the game took of itself (kept in the browser, taken again after a change to the game). Loading the game takes a few seconds, so it's only done once: the engine's memory is kept as it is right after (90 MB, in the browser's storage), and later starts go on from there in about a second. Scenes that changed are handed to the game; a change to its code, or a new or deleted image or sound, loads it again. A closed game stays in memory, asleep, so the next ▷ takes a moment (it needs about 500 MB). For how long (5 minutes at first) and how much graphics memory its images may fill (400 MB) are in the settings popup under **Play**, for each browser on its own (`lib/playSettings.ts`).

Its saves and settings are in the story folder's `.ignored/play/`, so every browser has the same ones, and they stay on this computer. They're apart from those of the installed game. One that can't be written is said, kept, and tried again with the next. Quit in the game's menus closes the view like Esc.

It works on GitHub Pages, too, and needs no Ren'Py installed. The game itself has to be on the computer: it's the one in the open folder, so "Online only" has no ▷.

- `server/play.ts` puts Ren'Py's web engine on the site (`renpy/<version>/`, 17 MB to download, which the browser keeps). The build and the dev server get it from renpy.org once, into `node_modules/.cache/renpy-web/`. The version is in `src/shared/play/version.ts`; for a new one, `server/play.ts` also needs its checksums (the error says what it got).
- `src/shared/lib/play.ts` is the app's side: it reads the game from the folder and gives it to the frame. A tool offers its own starting place with `useOfferPlay`. It also keeps the snapshot (the engine's memory) and the compiled scripts for the next start; a snapshot that doesn't work is thrown away and the game loaded as usual. Every command has a number, and the game says when it has done it; only then the app believes what it hears about that place. Scenes of a command the game never got to go along with the next one.
- `src/shared/play/frame.html` is the page the game runs in. It's sandboxed: in Chromium it has its own process, so it can't slow the app down (in Firefox it shares the app's, which stands still for moments while the game loads; the view's own animation runs on regardless). It takes the snapshot and puts it back.
- `src/shared/play/bridge.rpy` goes into that game (never into the story folder) and does what the app asks. Starting at a line, it runs everything before it in the file without waiting, so narrator, date, sprites, music and phone are as if played.

## Prompt Builder model

|                |                                                                                                                                        |
| -------------- | -------------------------------------------------------------------------------------------------------------------------------------- |
| **General**    | tags that are always in the prompt                                                                                                     |
| **Categories** | pick-one groups (Outfit, Expression, Pose, Hairstyle, … add your own). The selected tab goes into the prompt; ⃠ leaves the category out |
| **Toggles**    | on/off extras (accessories, props…). Any number can be on                                                                              |
| **Negative**   | optional, copied separately                                                                                                            |

Prompt order: General → categories (top to bottom) → toggles. Duplicate tags are dropped; `(smile:1.2)` and `smile` count as the same tag, and the first one wins.

Tags are stored as raw prompt text: `(cute face:1.2)` keeps its weight, and `// necklace` means the tag is switched off.

## Editing tags

- Type a tag and press Enter or `,`. Autocomplete searches the bundled Danbooru tag list (`public/data/tags.json`, see Tag data below). Pasting a comma list adds every tag.
- **Click** a tag to switch it off or on. **Ctrl+scroll** changes its weight in steps of 0.05; click the weight badge to reset it to 1. **Double-click** edits the tag. ✕ removes it.
- **Drag** tags within a list or between lists to move them; hold Ctrl to copy instead. You can also drop onto a preset tab or a toggle row, and drag tags in from the tag browser.
- While dragging, two boxes appear: drop on **Search on Danbooru** or **Search on Google** to look the tag up. If the browser blocks the new tab, a link is shown instead (or allow pop-ups for localhost).
- The right column searches all Danbooru tags and browses tag groups (Appearance / Expression / Pose / Clothing). A click adds or removes the tag in the tag list you last clicked.
- Ctrl+Shift+C copies the prompt.

## Tag data

```
python3 scripts/build_tags.py ../character-generator/danbooru.csv [--refresh]
```

This builds `public/data/tags.json` (search) from a Danbooru tag CSV (`tag,category,posts,"aliases"`) and `public/data/tag_groups.json` from Danbooru's tag-group wiki pages. The wiki pages are cached in `scripts/wiki_cache/`; add more groups in `SECTIONS`.
