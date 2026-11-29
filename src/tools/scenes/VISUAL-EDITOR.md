# Scenes tool: visual editor (build plan)

Clicking the Preview opens it as a fullscreen visual editor with a fixed 16:9 aspect ratio. Later it grows into a full
editor with a timeline and animations, where you drag a CG or sprite around and the tool writes the Ren'Py values
(`xpos`, `xalign`, `zoom`, …) directly. Picked on 2026-11-29, simplified the same day.

## Status (2026-11-29)

Steps 1–5 built and tried in the browser on a vault copy (side Preview, open/close morph, Space/arrows/wheel, a
choice following its `jump`, the phone stand-in). Files:
- `shared/lib/gameLayout.ts`: `parseLayout` (+ `DEFAULT_LAYOUT`), in the manifest as `layout` (MANIFEST_VERSION 5).
  Transforms now also carry `props` (their zoom/xalign/yalign); `placeOf` in `lib/stage.ts` uses them.
- `components/stage/`: `GameScreen.tsx` (the scaled 1920×1080 frame, `GameTextbox`, `GameChoices`), `layers.tsx`
  (background, sprites, phone stand-in, veil; the motion code moved here unchanged), `useScreen.ts` (what's on
  screen at the line, shared by both views), `crawl.tsx`, `Fullscreen.tsx`.
- Backgrounds are drawn at their own size, centred on the bottom edge (Ren'Py's default transform), not stretched.
- A sprite shown for the first time without `at` gets Ren'Py's `default` (zoom 1), like the game.
- The text speed is the game's `preferences.text_cps` (45), not Ren'Py's 40.
- The open/close morph carries the whole look, both ways: border, corners, text outline, name tab padding/corners,
  pattern tile and fill go from the side box's (measured from the DOM, `boxFrom` in Fullscreen.tsx, re-measured on
  close) to the game's (`LOOK` in GameScreen.tsx, checked against in-game screenshots: 80% fill, ~42px icons), through
  the `.say-box` CSS variables (--bw, --br, --fill, --tile-w/-h). The stage's rounded corners morph too.
- The whole morph (stage, corners, textbox) runs on one progress value (`p` in Fullscreen.tsx), so it all ends
  together. The text never rewraps on the way: the side's text (wrapped as there) and the game's are each moved and
  scaled from one place to the other and cross-fade halfway. Both crawls share one clock (`crawl.tsx`), so opening or
  closing carries on at the same character, and a skip in one is a skip in both.

Not done / known:
- Stages are still played top to bottom (no jumps): after a choice that jumps, the stage includes what the skipped
  branch did. Only stepping in the fullscreen view follows jumps.
- The textbox look is the app's say box (no mask/border images); only its size and place are the game's.

## The goal of v1

Sizes and positions match the game, so the proportions are right and a drag translates 1:1 into Ren'Py numbers. It is
**not** a pixel-exact copy: the looks (textbox pattern, border, outline) can stay close but simple. Fonts matter only
because they decide how much room the text takes.

## What was picked

- **One coordinate space:** a 1920×1080 stage element in Ren'Py pixels, scaled to fit with `transform: scale()`.
  Everything inside is placed with Ren'Py's rules (pos / anchor / align / zoom; `xalign` = `(screen − child) × align`),
  so a position on screen and a Ren'Py value convert both ways with one function.
- **Values come from the game's .rpy files** where they're simple to read: screen size (`gui.init`), the `define gui.*`
  sizes and fonts in `gui.rpy`, the transforms in `core/transitions.rpy`, the box sizes/positions/paddings of the
  say window, namebox and choice styles in `core/gui/say.rpy`, `preferences.text_cps`. Anything that isn't a plain
  number stays a hand-kept fallback.
- **v1 shows:** background, sprites, textbox + namebox, the text crawl (same font and size, so it wraps at the same
  width), transitions (existing motion code), choice buttons. The phone gets a stand-in box at its real size and place.
- **One renderer for both views.** The side Preview is the same stage shrunk, but its textbox stays outside (under) the
  image and keeps a narrower width there so the text stays readable. Opening fullscreen morphs the textbox from there
  into its in-game place and size (and back on close).
- **Fullscreen** = fills the app window (an overlay). The bars around the 16:9 stage are the theme colour. Esc closes.
- **Moving through the scene like the game:** click / Space / Enter goes to the next line (a click during the crawl
  finishes it first); ← / → and the wheel go back and forth. Closing puts the script cursor on the last line shown.

## Steps

1. **Read the layout** (`shared/lib/gameLayout.ts`, part of the manifest): screen size, textbox / namebox / dialogue /
   choice boxes, fonts and sizes, cps, transforms (replaces `BASE`/`named` in `placeOf` and `BASE_ZOOM` / `SCREEN_H`
   in Preview.tsx).
2. **The stage component** (`components/stage/`): the 1920×1080 element with background, sprites, textbox, namebox,
   choices and the fade veil, and a `textbox: "inside" | "outside"` placement. The current StageView / SpriteView /
   Backdrop / TextboxPreview logic moves into it; the motion code isn't changed.
3. **The side Preview switches to it** (textbox outside, narrower).
4. **Fullscreen view:** overlay, theme-coloured bars, the textbox morph, game-like navigation, Esc, cursor sync.
5. **Choice buttons** from `screen choice` + `gui.choice_button_*`.

## Known limits

- The browser can wrap the odd line one word differently from Ren'Py; the box sizes are still the same.
- Fullscreen needs the full images in `renpy/game/assets/`, not the AVIF thumbnails.
