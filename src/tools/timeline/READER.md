# Timeline: thread / character reader (build plan)

Read one thread (or one character) top to bottom like a document, and edit it there, without clicking every card.
Decided with the user on 2026-12-11. Nothing is stored separately: the page is built from `chapters/<id>.json` every
time it draws, and every edit goes straight into the events through `useTimeline.edit` (same undo, same save, same
Changes view). No `.md` files.

## Status (2026-12-11)

Built and tried in the browser on a vault copy: reading a thread and a character, typing in a title (Enter → note) and
a note (written to the chapter file), taking an event out + Ctrl+Z, "Show on the board", Esc back. The scene editor
was screenshotted before and after the move of its box styles: pixel-identical.

Where it lives: `components/Reader.tsx` + `reader.css`, `lib/reader.ts`, `reading`/`read` in `state.ts`, the book icon
in `components/Sidebar.tsx`, `ReaderBar` and `Main` in `Timeline.tsx`. Shared with Scenes: `src/shared/ui/boxes.css`,
`title-card.tsx`, `box-acts.tsx`.

Also decided while building: an empty note is hidden until you're in the box (focus, not hover, so nothing jumps
while you read). While reading, clicking a name in the sidebar reads that one; views and chapters go back to the board.

## What was picked

- **Opens from the sidebar:** a "Read" icon on each thread and character row (hover, like "Edit thread"). The board
  swaps for the page in the same place; Esc or the icon again goes back to the board.
- **Feels like the scene editor**, using the same pieces (see "Shared with Scenes"), not copies of them.
- **Order = story order:** chapters by `order`, events by `col` (then by board lane order for the same column). A quiet
  divider per chapter: its name and `when`. Chapters with no matching event don't show.
- **One box per event:** the title as an editable bold first line, the note as an editable text below it. Each box is
  bound to its event id, so typing `#` or renaming a title can't break anything.
  - Thread page: the box is tinted with the thread colour (like a dialogue box with its speaker's colour).
  - Character page: tinted with the character's colour.
  - Left margin (where scene editor names go): the event's characters, dot + name, "+N" if there are more.
  - Next to the hover icons: small dots for the event's _other_ threads (their colours, name on hover).
- **Hover icons, one row in the right margin (`Acts` style):**
  - Remove from this thread (character page: remove this character). The event stays on the board. Undo brings it back.
  - Open on board: back to the board, event selected and revealed (`nav` / `reveal`).
  - **No** move up/down: timing is changed on the board only.
  - **No** delete: that stays on the board.
- **No adding on the page** (user, 2026-12-11: it would mess up the board fast). New events are made on the board
  only, so there are no `+` slots. An empty page says so and offers "Back to the board".
- **Keys:** Enter in the title moves to the note; Enter in the note is a line break.
- **Opening:** the title card from the scene editor: "Thread" / "Character" as the small top line, the name crawling
  in, the rule, and the thread's own `notes` (or nothing) as the line under it. Then the boxes cascade in, as a scene
  does.
- **Motion:** the same pieces as the scene editor: `MotionList`/`MotionItem` (a new box drops in, a removed one
  crumples, the rest slide), `cascade` on open, `useWash` when the tint changes. Nothing new per tool
  (see the motion map in `scenes/components/boxes/motion.ts`).

## Shared with Scenes (consolidation, no behaviour change)

The scene boxes themselves (`SayBox`, `List`, `Acts`) are bound to the hidden CodeMirror file and its line numbers,
so they can't be used here as they are. What moves to shared code is the look and the generic parts:

1. **CSS:** the box frame, the margin label, the hover row, the title card
   (`.bx-box`, `.bx-say.bx-dlg`, `.bx-who`, `.bx-dot`, `.bx-acts`, `.bx-title*`,
   `.bx-col`/`.bx-page`) go into a shared stylesheet (`packages/ui` or `src/shared/ui/boxes.css`). `boxes.css`
   keeps only what's Scenes-only. Class names stay, so the scene editor's markup doesn't change.
2. **Components:** `TitleCard` → shared (it only takes strings). A shared `ActsRow`
   (the row container with the mousedown guard); Scenes' `Acts` puts its icons in it.
3. Check after the move: the scene editor looks and moves exactly as before (CDP smoke old vs new on a vault copy,
   see refactor-testing notes). No change to motion code.

## Build steps

1. Move the shared CSS and components (above), Scenes uses them, check nothing changed.
2. `lib/reader.ts`: `readerOf(doc, { kind: "thread" | "char", id })` → `[{ chapter, events[] }]` in story order;
   `leave(d, eventId, page)`. Pure functions on a draft, tested in Node.
3. State: `reading: { kind, id } | null` in the Timeline store (per browser, like the current view, not saved to
   views.json). Esc closes it.
4. `components/Reader.tsx`: page, title card, chapter dividers, `EventBox` (title + note fields with the draft
   pattern from Scenes' `useDraft`, so the caret doesn't jump while the store updates), acts.
   Edits use `edit(fn, "title:<id>")` / `"note:<id>"` keys, so typing merges into one undo step like the Inspector.
5. Sidebar: the Read icon on thread and character rows; Timeline.tsx swaps Board ↔ Reader.
6. Help text (`lib/help.ts`) and the `pnpm check` gate (oxlint, fallow).
7. Try it in the browser on a vault copy: read, type, remove, undo, open on board, a second author's change
   arriving while reading.

## Open / not decided

- Board filter while reading: the page ignores the board's filter (shows the whole thread). Coming back to the board
  keeps the filter as it was.
