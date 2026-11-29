# Scenes tool: visual editor (build plan)

Clicking the Preview opens it as a fullscreen visual editor with a fixed 16:9 aspect ratio. v1 does one thing: what it shows
is _exactly_ the game (size, position, look, timing). Later it grows into a full editor with a timeline and animations.
Picked on 2026-11-29.

## What was picked

- **Renderer: DOM.** One stage element, 1920×1080 in Ren'Py pixels, scaled to fit with `transform: scale()`. Ren'Py's
  placement rules (pos / anchor / align / zoom, `xalign` = `(screen − child) × align`) ported to TS. `Frame` →
  `border-image`, `AlphaMask` → `mask-image`, `TintMatrix` → colour matrix, text outline → `paint-order: stroke`.
  Transitions keep the existing motion code (`lib/motion.ts`, the enter/exit rules in `Preview.tsx`).
- **Values come from the game's .rpy files**, read like characters and images already are (`shared/lib/gameFiles.ts`):
  `gui.init(…)` and `define gui.*` in `gui.rpy`, the transforms in `core/transitions.rpy`, the `say_window` /
  `<char>_window` / `namebox` / `say_label` / `say_dialogue` / `choice_*` styles in `core/gui/say.rpy`
  (`make_textbox_bg(color, pattern)`), `preferences.text_cps` in `options.rpy`. Nothing hard-coded except a fallback
  when a value can't be read (shown as a problem).
- **v1 shows:** background, sprites, textbox + namebox, the text crawl (cps, pauses, outline, the game's wrap width),
  transitions, choice buttons. **Not in v1:** the phone (≈5.2k lines of Ren'Py + ≈2.9k of glass with custom GL
  shaders); it shows a marked stand-in where the phone would be. Its own step later, measured with the screenshot check.
- **One renderer for both views.** The side Preview is the same stage shrunk, but its textbox stays outside (under) the
  image and keeps a narrower width there so the text stays readable. Opening fullscreen morphs the textbox from there
  into its in-game place and size (and back on close).
- **Fullscreen** = fills the app window (an overlay, not the browser Fullscreen API). The bars around the 16:9 stage
  are the theme colour, not black. Esc closes.
- **Moving through the scene like the game:** click / Space / Enter goes to the next line with its transitions and
  crawl (a click during the crawl finishes it first, like Ren'Py); ← / → and the wheel go back and forth. Choices show
  as the game's buttons. Closing puts the script cursor on the last line shown.
- **Screenshot check.** `renpy/game/dev/` gets a script, active only with `config.developer`, that jumps to chosen
  lines and saves `renpy.screenshot()`s (text crawl skipped, transitions finished). The tool renders the same lines at
  1920×1080 and diffs them with pixelmatch: a diff image plus a % per line.

## Steps

1. **Read the game's layout** (`shared/lib/gameLayout.ts`): screen size, textbox / namebox / dialogue / choice styles
   per character, fonts, outlines, cps, transforms (replaces `BASE`/`named` in `placeOf` and `BASE_ZOOM` /
   `SCREEN_H` in Preview.tsx). Part of the manifest, so it updates when the game files change.
2. **The stage component** (`components/stage/`): a 1920×1080 element in game pixels holding background, sprites,
   textbox, namebox, choices and the fade veil. It takes a `textbox: "inside" | "outside"` placement. The current
   StageView / SpriteView / Backdrop / TextboxPreview logic moves into it unchanged (motion code is not touched,
   see the perf/motion rules).
3. **The textbox as the game draws it:** mask + colour, the staggered icon pattern (50 px icons, 100×50 grid, odd rows
   offset, 40% alpha, tinted 0.85 darker), the 16 px 9-slice border, padding (60, 40, 60, 60), the namebox pill at
   (300, 807) anchored at its bottom, Nunito Bold 40 with the 3 px `#2f2924` outline, JosefinSans Bold 38 for names.
4. **The side Preview switches to the stage component** (textbox outside, narrower).
5. **Fullscreen view:** the overlay, the theme-coloured bars, the textbox morph, game-like navigation, Esc, and the
   cursor sync on close.
6. **Choice buttons** from `screen choice` + `gui.choice_button_*`.
7. **Screenshot check:** the dev script, then a diff view in the tool (pixelmatch).

## Known limits

- Text: the browser shapes, hints and breaks lines differently from Ren'Py (FreeType/HarfBuzz and its own line
  breaker). Expect near-identical glyphs, and the odd line that wraps one word differently; the screenshot check shows
  which.
- Full-size images: fullscreen needs the files in `renpy/game/assets/`, not the AVIF thumbnails.
