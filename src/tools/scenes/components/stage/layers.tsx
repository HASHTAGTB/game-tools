import { useLayoutEffect, useRef, type CSSProperties } from "react";
import type { TargetAndTransition, Transition } from "motion/react";
import { useAssetImage, type AssetImage } from "@/shared/lib/assetUrl";
import type { Manifest } from "@/shared/lib/manifest";
import { DEFAULT_LAYOUT, type GameLayout } from "@/shared/lib/gameLayout";
import { cn } from "@game-tools/ui/cn";
import { AnimatePresence, m, spring } from "@game-tools/ui/motion";
import { look } from "../../lib/look";
import { lengthOf, type Cue, type Motion } from "../../lib/motion";
import { useSpriteFiles } from "../../lib/sprites";
import { placeOf, type Sprite, type Stage } from "../../lib/stage";

/* What's on the game's screen behind the textbox, drawn in game pixels inside a GameScreen (./GameScreen.tsx): the
   background, the sprites, the phone's place and the fade veil, with the lines' transitions (enter/exit rules below). */

type Target = Record<string, string | number>;
type Enter = { initial: Target | false; transition: Transition };

const OFF = { left: "-40%", right: "140%", top: "-110%", bottom: "110%" };
const WIPE_FROM = {
  right: "inset(0% 100% 0% 0%)",
  left: "inset(0% 0% 0% 100%)",
  top: "inset(100% 0% 0% 0%)",
  bottom: "inset(0% 0% 100% 0%)",
};
const SHOWN = "inset(0% 0% 0% 0%)";
const instant = { duration: 0 };
/** Under a fade everything changes at once, when the screen is covered. */
const atDark = (c: Cue): Transition => ({ duration: 0, delay: c.fade!.out });

/** How something comes on: from where, and how long it takes. `slides`: it can come in from a side (sprites). */
function enterOf(x: Motion | null | undefined, c: Cue, slides = false): Enter {
  if (c.fade) return { initial: { opacity: 0 }, transition: atDark(c) };
  switch (x?.kind) {
    case "dissolve":
      return { initial: { opacity: 0 }, transition: { duration: x.d, ease: "linear" } };
    case "zoom":
      return {
        initial: { opacity: 0, scale: 0.6 },
        transition: { duration: x.d, ease: "easeOut" },
      };
    case "wipe":
      return {
        initial: { clipPath: WIPE_FROM[x.side] },
        transition: { duration: x.d, ease: "linear" },
      };
    case "slide":
      if (!slides)
        return { initial: { opacity: 0 }, transition: { duration: x.d, ease: "linear" } };
      return {
        initial:
          x.side === "left" || x.side === "right" ? { left: OFF[x.side] } : { y: OFF[x.side] },
        transition: { duration: x.d, ease: x.ease ? "easeOut" : "linear" },
      };
    default:
      return { initial: false, transition: instant };
  }
}

/** How something goes. `under`: something new comes on over it, so it stays as it is until that has finished. */
function exitOf(x: Motion | null | undefined, c: Cue, under = false): TargetAndTransition {
  if (c.fade) return { opacity: 0, transition: atDark(c) };
  if (!x || x.kind === "move" || x.kind === "punch" || x.kind === "fade")
    return { opacity: 0, transition: instant };
  if (under) return { opacity: 0, transition: { duration: 0, delay: lengthOf(x) } };
  switch (x.kind) {
    case "zoom":
      return { opacity: 0, scale: 0.6, transition: { duration: x.d, ease: "easeIn" } };
    case "slide":
      return {
        ...(x.side === "left" || x.side === "right" ? { left: OFF[x.side] } : { y: OFF[x.side] }),
        transition: { duration: x.d, ease: x.ease ? "easeIn" : "linear" },
      };
    default:
      return { opacity: 0, transition: { duration: x.d, ease: "linear" } };
  }
}

const SHAKE = {
  y: ["0 0", "0 1.2%", "0 -1.2%", "0 .8%", "0 -.6%", "0 0"],
  x: ["0 0", "1.2% 0", "-1.2% 0", ".8% 0", "-.6% 0", "0 0"],
};

/** The background and the sprites as the game shows them, from the game's own images where this backend can read them
 *  (else the background's name on a tinted backdrop and sprites as tinted figures), with the lines' transitions. Fills
 *  a GameScreen (game pixels) and clips to it. */
export function StageLayers({
  stage,
  cue,
  manifest,
  over,
  marks = false,
  asGame = false,
}: {
  stage: Stage;
  cue: Cue;
  manifest: Manifest | null;
  over?: Over;
  /** mark sprites shown by a stand-in look (the side Preview; the fullscreen view stays like the game) */
  marks?: boolean;
  /** a missing background as the game shows it: grey, with its name at the top */
  asGame?: boolean;
}) {
  const bg = stage.background;
  // like a sprite's look: while a new background is still being read the old one stays, and the change plays once it's
  // there (else its transition would play on an empty frame and the image pop in after)
  const { pending } = useImage(
    bg && bg !== "black" ? manifest?.imageFiles[bg] : null,
    manifest,
    over,
  );
  const lastBg = useRef(bg);
  if (!pending) lastBg.current = bg;
  const shownBg = pending ? lastBg.current : bg;
  const frame = useRef<HTMLDivElement>(null);
  const veil = useRef<HTMLDivElement>(null);
  const layout = manifest?.layout ?? DEFAULT_LAYOUT;
  // before the first frame of the new stage, so a fade covers it from the start
  useLayoutEffect(() => {
    if (cue.punch)
      frame.current?.animate(
        SHAKE[cue.punch].map((translate) => ({ translate })),
        { duration: 300 },
      );
    const f = cue.fade,
      v = veil.current;
    if (f && v) {
      const t = f.out + f.hold + f.in || 1;
      v.style.background = f.color;
      v.animate(
        [
          { opacity: 0 },
          { opacity: 1, offset: f.out / t },
          { opacity: 1, offset: (f.out + f.hold) / t },
          { opacity: 0 },
        ],
        { duration: t * 1000 },
      );
    }
  }, [cue]);
  return (
    <div className="absolute inset-0 overflow-hidden bg-black">
      <div ref={frame} className="absolute inset-0">
        <AnimatePresence initial={false} custom={cue}>
          <Backdrop
            key={shownBg ?? ""}
            bg={shownBg}
            cue={cue}
            manifest={manifest}
            over={over}
            asGame={asGame}
          />
        </AnimatePresence>
        <div className="absolute inset-0 z-[2]">
          <AnimatePresence initial={false} custom={cue}>
            {stage.sprites.map((sp) => (
              <SpriteView
                key={sp.tag}
                sprite={sp}
                cue={cue}
                manifest={manifest}
                over={over}
                mark={marks}
              />
            ))}
          </AnimatePresence>
        </div>
        {stage.phone && <PhoneStandIn layout={layout} />}
      </div>
      <div ref={veil} className="pointer-events-none absolute inset-0 z-[4] opacity-0" />
    </div>
  );
}

/** What's there without an image: black, the name's own colours, or the game's grey (`asGame`). */
function bareBackdrop(bg: string | null, asGame: boolean) {
  if (!bg || bg === "black") return "#000";
  if (asGame) return "#aaa";
  // oxlint-disable-next-line typescript/no-misused-spread -- a hash: any split works, this one keeps the hues as they are
  const hue = [...bg].reduce((h, c) => (h * 31 + c.charCodeAt(0)) % 360, 7);
  return `linear-gradient(180deg, hsl(${hue} 22% 30%), hsl(${(hue + 40) % 360} 18% 16%))`;
}

/** One background: its image, or its name's colours while there is none (nothing while it's still being read, so the
 *  stand-in doesn't flash up; StageView normally waits for the image before showing a new one). A new one comes on
 *  over the old. */
function Backdrop({
  bg,
  cue,
  manifest,
  over,
  asGame,
}: {
  bg: string | null;
  cue: Cue;
  manifest: Manifest | null;
  over?: Over;
  asGame: boolean;
}) {
  const { img, pending } = useImage(
    bg && bg !== "black" ? manifest?.imageFiles[bg] : null,
    manifest,
    over,
  );
  const url = img?.url;
  const e = enterOf(cue.background, cue);
  return (
    <m.div
      className="absolute inset-0"
      style={{
        background: pending || url ? "transparent" : bareBackdrop(bg, asGame),
      }}
      initial={e.initial}
      animate={{ opacity: 1, scale: 1, clipPath: SHOWN, zIndex: 1 }}
      transition={e.transition}
      variants={{ out: (c: Cue) => ({ zIndex: 0, ...exitOf(c.background, c, true) }) }}
      exit="out"
    >
      {url && img && (
        <img
          src={url}
          alt=""
          className="absolute max-w-none"
          draggable={false}
          style={backdropBox(img, manifest?.layout ?? DEFAULT_LAYOUT)}
        />
      )}
      {asGame && !pending && !url && bg !== "black" && (
        <span className="absolute inset-x-0 top-0 text-center text-[22px] text-black">{bg}</span>
      )}
    </m.div>
  );
}

/** Images a peek brings along (asset path → thumbnail), used instead of reading those files. */
type Over = Record<string, AssetImage> | undefined;
function useImage(file: string | null | undefined, manifest: Manifest | null, over: Over) {
  const given = file ? over?.[file] : undefined;
  const read = useAssetImage(given ? null : file, manifest);
  return given ? { img: given, pending: false } : read;
}

/** How a sprite that stays on gets to its new place: with the fade, the written move, or a small glide. */
function glideOf(cue: Cue, tag: string): Transition {
  if (cue.fade) return atDark(cue);
  const mv = cue.move[tag];
  if (mv?.kind === "move" || mv?.kind === "slide")
    return { duration: mv.d, ease: mv.ease ? "easeInOut" : "linear" };
  return spring.smooth;
}

/** How a sprite's new look comes in: with the fade, the written transition, or at once. */
function swapOf(cue: Cue, tag: string): Enter {
  if (cue.fade) return { initial: { opacity: 0 }, transition: atDark(cue) };
  const lk = cue.look[tag];
  if (lk)
    return { initial: { opacity: 0 }, transition: { duration: lengthOf(lk), ease: "linear" } };
  return { initial: false, transition: instant };
}

/** How a sprite's old look goes when a new one comes: under the new one, gone once that's in. */
const swapOut = (tag: string) => ({
  out: (k: Cue) => ({ zIndex: 0, ...exitOf(k.look[tag], k, true) }),
});

/** Where a sprite's image sits on the point it stands on: its height on screen in game pixels, and its top edge from
 *  yalign (Ren'Py: (screen − height) × yalign). Without a known size: 85% high, on the bottom edge. */
function imageBox(img: AssetImage, zoom: number, x: number, y: number, layout: GameLayout) {
  const h = img.h || null;
  const hz = h ? h * zoom : null;
  return {
    height: hz ?? "85%",
    top: hz ? (layout.h - hz) * y : undefined,
    bottom: hz ? undefined : 0,
    aspectRatio: img.w && h ? `${img.w} / ${h}` : undefined,
    translate: `-${x * 100}% 0`,
  };
}

/** One sprite where it stands: the game's image (anchored like xalign/yalign 1.0 do), or while there is none a
 *  stand-in look (when the settings ask for one, `useSpriteFiles`) or a tinted figure with the character's name. It comes, goes, moves and changes its look the way the script says; a move
 *  written without a transition still glides a little, so you can see who went where. While a new look is still being
 *  read the old one stays (the change plays once it's there), never the stand-in figure. */
function SpriteView({
  sprite: sp,
  cue,
  manifest,
  over,
  mark,
}: {
  sprite: Sprite;
  cue: Cue;
  manifest: Manifest | null;
  over?: Over;
  /** tag a stand-in look with the look it stands in for */
  mark: boolean;
}) {
  const { x, y, zoom, scale } = placeOf(sp.at, manifest?.positions);
  const { file, standIn } = useSpriteFiles()(manifest, sp);
  const { img: read, pending } = useImage(file, manifest, over);
  const last = useRef<AssetImage | null>(null);
  if (!pending) last.current = read;
  const img = pending ? last.current : read;
  const c = look(manifest, sp.tag);
  const tag = sp.tag;

  const come = enterOf(cue.enter[tag], cue, true);
  const glide = glideOf(cue, tag);
  const swap = swapOf(cue, tag);

  const layout = manifest?.layout ?? DEFAULT_LAYOUT;
  // The outer box is the point the sprite stands on (no width); each look sits on it by its own size, so an old look
  // fading out and a new one fading in are both where they belong (never side by side in a shared box).
  return (
    <m.div
      className="absolute inset-y-0 w-0"
      style={{ originY: 1 }}
      initial={come.initial}
      animate={{ left: `${x * 100}%`, opacity: 1, y: "0%", scale: 1 }}
      transition={tag in cue.enter ? come.transition : glide}
      variants={{ out: (k: Cue) => exitOf(k.exit[tag], k) }}
      exit="out"
    >
      <AnimatePresence initial={false} custom={cue}>
        {img?.url ? (
          <SpriteImage
            key={img.url}
            img={img}
            box={imageBox(img, zoom, x, y, layout)}
            tag={tag}
            name={c.name}
            look={sp.attrs.join(" ")}
            swap={swap}
            standIn={standIn}
            mark={mark}
          />
        ) : pending ? null : (
          <SpriteFigure
            key={`fig:${sp.attrs.join(" ")}`}
            tag={tag}
            name={c.name}
            color={c.color}
            look={sp.attrs.slice(1).join(" ")}
            height={74 * scale}
            swap={swap}
          />
        )}
      </AnimatePresence>
    </m.div>
  );
}

/** One look of a sprite, sized and placed by `box`. A stand-in look can carry a tag (`mark`) saying which look it
 *  stands in for. */
function SpriteImage({
  img,
  box,
  tag,
  name,
  look,
  swap,
  standIn,
  mark,
}: {
  img: AssetImage;
  box: CSSProperties;
  tag: string;
  name: string;
  /** the sprite's words as written ("casual happy") */
  look: string;
  swap: Enter;
  standIn: boolean;
  mark: boolean;
}) {
  const alt = `${name} ${look}`;
  return (
    <m.div
      className="absolute left-0"
      style={box}
      initial={swap.initial}
      animate={{ opacity: 1, zIndex: 1 }}
      transition={swap.transition}
      variants={swapOut(tag)}
      exit="out"
    >
      <img
        src={img.url}
        alt={standIn ? `${alt} (no image, stand-in shown)` : alt}
        draggable={false}
        className={cn("h-full max-w-none", img.w ? "w-full" : "w-auto")}
      />
      {mark && standIn && <StandInMark missing={look} />}
    </m.div>
  );
}

/** The tinted figure with the character's name and look, for a sprite with no image (and no stand-in look). */
function SpriteFigure({
  tag,
  name,
  color,
  look,
  height,
  swap,
}: {
  tag: string;
  name: string;
  color: string;
  look: string;
  /** % of the screen */
  height: number;
  swap: Enter;
}) {
  return (
    <m.div
      className="absolute bottom-0 left-0 flex flex-col items-center justify-start rounded-t-[999px] pt-[14%]"
      style={{
        height: `${height}%`,
        translate: "-50% 0",
        aspectRatio: (0.34 * 16) / 9,
        background: `color-mix(in srgb, ${color} 42%, #1f1c1a)`,
        boxShadow: `inset 0 0 0 1.5px color-mix(in srgb, ${color} 70%, transparent)`,
      }}
      initial={swap.initial}
      animate={{ opacity: 1, zIndex: 1 }}
      transition={swap.transition}
      variants={swapOut(tag)}
      exit="out"
    >
      <span className="max-w-full truncate px-1 font-sans text-xs font-semibold text-paper">
        {name}
      </span>
      <span className="max-w-full truncate px-1 text-center font-talk text-[11px] leading-tight text-paper/75">
        {look}
      </span>
    </m.div>
  );
}

/** On a stand-in look, at its feet: which look has no image yet. In game pixels, so it reads at Preview size. */
function StandInMark({ missing }: { missing: string }) {
  return (
    <span
      title="This look has no image; a stand-in is shown (Settings → Missing sprites)"
      className="absolute bottom-10 left-1/2 max-w-[200%] -translate-x-1/2 truncate whitespace-nowrap rounded-full border-[6px] border-dashed border-paper/70 bg-ink/85 px-10 py-4 font-talk text-[64px] leading-none text-paper"
    >
      no image: {missing || "no look"}
    </span>
  );
}

/** A background as Ren'Py's default transform shows it: its own size, centred, standing on the bottom edge. */
function backdropBox(img: AssetImage, layout: GameLayout) {
  return { width: img.w, height: img.h, left: (layout.w - img.w) / 2, top: layout.h - img.h };
}

/** Where the phone is on screen (its frame's size and the game's default position); what's on it isn't drawn yet. */
function PhoneStandIn({ layout }: { layout: GameLayout }) {
  const p = layout.phone,
    at = p.at[p.default] ?? Object.values(p.at)[0];
  return (
    <div
      className="absolute z-[3] grid place-items-center rounded-[48px] border-[6px] border-dashed border-paper/60 bg-ink/70 font-talk text-[32px] text-paper/80"
      style={{ left: at.x, top: at.y, width: p.w, height: p.h }}
    >
      Phone
    </div>
  );
}
