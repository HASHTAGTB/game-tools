import {
  forwardRef,
  useLayoutEffect,
  useRef,
  useState,
  type CSSProperties,
  type ReactNode,
} from "react";
import { boxLook, characterOf } from "@/shared/lib/game";
import type { Manifest } from "@/shared/lib/manifest";
import type { GameLayout, TextStyle } from "@/shared/lib/gameLayout";
import { cn } from "@game-tools/ui/cn";
import type { MotionValue } from "@game-tools/ui/motion";
import { SayTab } from "@/shared/ui/say-tab";
import type { Choices } from "../../lib/playback";
import { Crawled, type Crawl } from "./crawl";
import { gameBox, mixBox, paint, type SideBox } from "./morph";
import type { Say } from "./useScreen";

/** The game's screen: `children` are placed in game pixels (layout.w × layout.h, 1920×1080), and the whole screen is
 *  scaled to the element's width. A position inside is a position in the game, so what's drawn here has the game's
 *  sizes and proportions (not its exact looks). */
type ScreenProps = {
  layout: GameLayout;
  className?: string;
  style?: CSSProperties;
  children: ReactNode;
  onClick?: () => void;
} & Record<`data-${string}`, string | boolean>;
export const GameScreen = forwardRef<HTMLDivElement, ScreenProps>(function GameScreen(
  { layout, className, style, children, onClick, ...data },
  ref,
) {
  const box = useRef<HTMLDivElement>(null);
  const [k, setK] = useState(0);
  useLayoutEffect(() => {
    const el = box.current!;
    const measure = () => setK(el.clientWidth / layout.w);
    measure();
    const ro = new ResizeObserver(measure);
    ro.observe(el);
    return () => ro.disconnect();
  }, [layout.w]);
  return (
    <div
      ref={(el) => {
        box.current = el;
        if (typeof ref === "function") ref(el);
        else if (ref) ref.current = el;
      }}
      {...data}
      className={cn("relative", className)}
      style={{ aspectRatio: `${layout.w} / ${layout.h}`, ...style }}
      onClick={onClick}
    >
      <div
        className="absolute left-0 top-0 origin-top-left"
        style={{
          width: layout.w,
          height: layout.h,
          scale: k || undefined,
          visibility: k ? undefined : "hidden",
        }}
      >
        {children}
      </div>
    </div>
  );
});

/** CSS for one of the game's text styles (sizes in game pixels). */
function textCss(t: TextStyle): CSSProperties {
  return {
    fontFamily: `"${t.family}"`,
    fontWeight: t.weight,
    fontSize: t.size,
    lineHeight: `${t.line}px`,
    color: t.color,
    ...(t.outline && {
      WebkitTextStroke: `${t.outline * 2}px ${t.outlineColor}`,
      paintOrder: "stroke fill",
    }),
  };
}

/** The textbox's colours for `say`: the speaker's box, the POV character's for narration (someone without a box of
 *  their own gets the game's plain one); `speaker`: who's talking, if the game knows them. */
export function sayLook(say: Say | null, pov: string | null, manifest: Manifest | null) {
  const speaker = say?.who ? characterOf(manifest, say.who) : null;
  const lk = say?.who ? boxLook(manifest, speaker?.box ? say.who : null) : boxLook(manifest, pov);
  return {
    speaker,
    color: lk.color,
    style: {
      "--char": lk.color,
      "--pattern": lk.pattern ? `url(${lk.pattern})` : "none",
    } as CSSProperties,
  };
}

/** The name tab over the box: the speaker's, or their id with a "?" when the game doesn't know them. */
export function NameTab({
  say,
  look: { speaker, color },
  className,
  style,
}: {
  say: Say;
  look: ReturnType<typeof sayLook>;
  className?: string;
  style?: CSSProperties;
}) {
  if (speaker)
    return (
      <SayTab
        id={say.who!}
        name={speaker.name}
        color={speaker.color ?? color}
        className={className}
        style={style}
      />
    );
  return say.who ? (
    <span className={cn("say-tab text-coral", className)} style={style}>
      {say.who}?
    </span>
  ) : null;
}

/** The game's textbox where the game has it: the say window's box, the text at its padding in the game's font and
 *  size (so it wraps where the game wraps), the namebox at its place, the line written out by `crawl`. `from` + `p`:
 *  morph from the side Preview's textbox (`p` 0) to the game's (`p` 1): place, sizes, border, corners, pattern and fill
 *  go from its look to the game's. The text never rewraps on the way: the side's text (wrapped as there) and the
 *  game's (wrapped as in the game) are each scaled and moved from one place to the other, and cross-fade halfway. */
export function GameTextbox({
  say,
  pov,
  manifest,
  layout,
  crawl,
  from,
  p,
  color,
}: {
  say: Say | null;
  pov: string | null;
  manifest: Manifest | null;
  layout: GameLayout;
  crawl: Crawl;
  from: SideBox | null;
  p: MotionValue<number>;
  /** the box's colour instead of the one it would have */
  color?: string;
}) {
  const els = {
    box: useRef<HTMLDivElement>(null),
    tab: useRef<HTMLDivElement>(null),
    look: useRef<HTMLDivElement>(null),
    text: useRef<HTMLParagraphElement>(null),
    side: useRef<HTMLParagraphElement>(null),
  };
  const tb = layout.textbox,
    d = layout.dialogue;
  const game = gameBox(layout);
  // where the game's text sits in the box, and its size
  const gt = { x: tb.pad.l, y: tb.pad.t, size: d.size };

  // the box's lengths are set here, not by React: every frame of the morph, from the one progress value (so it all ends
  // together, with the stage), or the game's once it's in
  const vals = useRef({ game, from, gt });
  vals.current = { game, from, gt };
  useLayoutEffect(() => {
    const apply = (v: number) => {
      const { game, from, gt } = vals.current;
      const look = from ? mixBox(from, game, v) : game;
      paint(els.box.current, look.box);
      paint(els.tab.current, look.tab);
      paint(els.look.current, look.look);
      if (!from) return;
      // both texts go along the same path, each scaled from its own size
      const st = from.text;
      const x = st.x + (gt.x - st.x) * v,
        y = st.y + (gt.y - st.y) * v,
        size = st.size + (gt.size - st.size) * v;
      const fade = Math.min(1, Math.max(0, (v - 0.3) / 0.4)),
        ease = fade * fade * (3 - 2 * fade);
      const place = (
        el: HTMLElement | null,
        at: { x: number; y: number; size: number },
        opacity: number,
      ) => {
        if (!el) return;
        el.style.transform =
          v === 1 && at === gt
            ? ""
            : `translate(${x - at.x}px, ${y - at.y}px) scale(${size / at.size})`;
        el.style.opacity = `${opacity}`;
        el.style.visibility = opacity ? "" : "hidden";
      };
      place(els.text.current, gt, ease);
      place(els.side.current, st, 1 - ease);
    };
    apply(from ? p.get() : 1);
    return from ? p.on("change", apply) : undefined;
  }); // every render: the elements and values may have changed

  const lk = sayLook(say, pov, manifest);
  if (!say) return null;
  const tabCss: CSSProperties = {
    ...textCss(layout.name),
    fontSize: undefined,
    lineHeight: undefined,
    color: undefined,
    marginBottom: 0,
    minWidth: "var(--tab-minw)",
    padding: "var(--tab-pt) var(--tab-pr) var(--tab-pb) var(--tab-pl)",
    borderRadius: "var(--tab-r) var(--tab-r) 0 0",
  };
  return (
    <div
      ref={els.box}
      className="absolute z-[5]"
      style={color ? ({ ...lk.style, "--char": color } as CSSProperties) : lk.style}
    >
      {/* cut at the box's top edge (`--tab-clip` above the tab's bottom): the box is see-through here, so a tab ducking
          away on a speaker change would show through it; it slides into a slot instead */}
      <div
        ref={els.tab}
        className="absolute flex items-end"
        style={{ translate: "0 -100%", clipPath: "inset(-200px -200px var(--tab-clip) -200px)" }}
      >
        <NameTab say={say} look={lk} className="text-center" style={tabCss} />
      </div>
      {/* the box's look under the text (its border inside the box, like the game's frame) */}
      <div ref={els.look} className="say-box" style={{ position: "absolute", inset: 0 }} />
      <p
        ref={els.text}
        className="absolute m-0 origin-top-left whitespace-pre-wrap"
        style={{ ...textCss(d), left: gt.x, top: gt.y, width: tb.w - tb.pad.l - tb.pad.r }}
      >
        <Crawled crawl={crawl} />
      </p>
      {from && (
        <p
          ref={els.side}
          aria-hidden
          className="say-text absolute m-0 origin-top-left whitespace-pre-wrap"
          style={{
            left: from.text.x,
            top: from.text.y,
            width: from.text.w,
            fontFamily: from.text.font,
            fontWeight: from.text.weight,
            fontSize: from.text.size,
            lineHeight: `${from.text.line}px`,
            WebkitTextStrokeWidth: from.text.stroke,
          }}
        >
          <Crawled crawl={crawl} />
        </p>
      )}
    </div>
  );
}

/** The choice screen: the game's buttons stacked around its y, centred, at its width and padding. `onPick`: a click. */
export function GameChoices({
  choices,
  layout,
  onPick,
}: {
  choices: Choices;
  layout: GameLayout;
  onPick?: (line: number) => void;
}) {
  const c = layout.choice;
  return (
    <div
      className="absolute z-[5] flex flex-col"
      style={{
        left: (layout.w - c.w) / 2,
        top: c.y,
        width: c.w,
        gap: c.spacing,
        translate: "0 -50%",
      }}
    >
      {choices.items.map((it) => (
        <button
          key={it.line}
          type="button"
          onClick={(e) => {
            e.stopPropagation();
            onPick?.(it.line);
          }}
          className="rounded-[26px] bg-ink/85 ring-4 ring-paper/25 ring-inset transition-colors hover:ring-paper/60 hover:!text-(--hover)"
          style={
            {
              ...textCss(c.text),
              width: c.w,
              padding: `${c.pad.t}px ${c.pad.r}px ${c.pad.b}px ${c.pad.l}px`,
              textAlign: c.text.xalign === 0.5 ? "center" : c.text.xalign > 0.5 ? "right" : "left",
              "--hover": c.hover,
            } as CSSProperties
          }
        >
          {it.text}
        </button>
      ))}
    </div>
  );
}
