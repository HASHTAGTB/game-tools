import { forwardRef, useLayoutEffect, useMemo, useRef, useState, type CSSProperties, type ReactNode } from "react";
import { boxLook, characterOf, type Manifest } from "@/shared/lib/game";
import type { GameLayout, TextStyle } from "@/shared/lib/gameLayout";
import { cn } from "@/shared/lib/utils";
import type { MotionValue } from "@/shared/ui/motion";
import { SayTab } from "@/shared/ui/say-tab";
import type { SideBox } from "../../lib/ui";
import { beatsOf } from "../../lib/renpyText";
import { Crawled, useCrawl } from "./crawl";
import type { Choices, Say } from "./useScreen";

/** The game's screen: `children` are placed in game pixels (layout.w × layout.h, 1920×1080), and the whole screen is
 *  scaled to the element's width. A position inside is a position in the game, so what's drawn here has the game's
 *  sizes and proportions (not its exact looks). */
type ScreenProps = { layout: GameLayout; className?: string; style?: CSSProperties; children: ReactNode; onClick?: () => void } & Record<`data-${string}`, string | boolean>;
export const GameScreen = forwardRef<HTMLDivElement, ScreenProps>(
  function GameScreen({ layout, className, style, children, onClick, ...data }, ref) {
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
      <div ref={el => { box.current = el; if (typeof ref === "function") ref(el); else if (ref) ref.current = el; }}
        {...data} className={cn("relative", className)} style={{ aspectRatio: `${layout.w} / ${layout.h}`, ...style }} onClick={onClick}>
        <div className="absolute left-0 top-0 origin-top-left" style={{ width: layout.w, height: layout.h, scale: k || undefined, visibility: k ? undefined : "hidden" }}>
          {children}
        </div>
      </div>
    );
  });

/** CSS for one of the game's text styles (sizes in game pixels). */
export function textCss(t: TextStyle): CSSProperties {
  return {
    fontFamily: `"${t.family}"`, fontWeight: t.weight, fontSize: t.size, lineHeight: `${t.line}px`, color: t.color,
    ...(t.outline && { WebkitTextStroke: `${t.outline * 2}px ${t.outlineColor}`, paintOrder: "stroke fill" }),
  };
}

/** Where the textbox starts when it morphs in from the side Preview's: its `SideBox` in game pixels, x/y relative to the
 *  screen. */
export type TextboxFrom = SideBox;

/** The game's look of the box (its textbox images in assets/gui and `make_textbox_bg` in core/gui/say.rpy): a 6px white
 *  border with ~24px corners, the colour at `cc` (80%) over the screen, the pattern icons at ~42px (the side box's tile
 *  has them at 30px, so it's scaled up). The namebox's corners are 12px. */
const LOOK = { bw: 6, br: 24, fill: 80, tile: 42 / 30, tabR: 12 };

/** The game's textbox where the game has it: the say window's box, the text at its padding in the game's font and
 *  size (so it wraps where the game wraps), the namebox at its place. Written out like the game does (pauses
 *  included) once the transitions on the way (`wait` seconds) have played. `from` + `p`: morph from there (`p` 0) to
 *  the game's (`p` 1): place, sizes, border, corners, pattern and fill go from the side box's look to the game's. The
 *  text never rewraps on the way: the side's text (wrapped as there) and the game's (wrapped as in the game) are each
 *  scaled and moved from one place to the other, and cross-fade halfway. */
export function GameTextbox({ say, pov, manifest, layout, restart, wait, from, p, onCrawl }: {
  say: Say | null; pov: string | null; manifest: Manifest | null; layout: GameLayout; restart: number; wait: number;
  from?: TextboxFrom | null; p?: MotionValue<number>; onCrawl?: (done: boolean, skip: () => void) => void;
}) {
  const beats = useMemo(() => (say ? beatsOf(say.raw, layout.cps) : []), [say?.raw, layout.cps]);   // eslint-disable-line react-hooks/exhaustive-deps
  const [shown, skip] = useCrawl(beats, `${restart}:${say?.n}`, wait);
  // the fullscreen view's click: finish the line first, then go on
  useLayoutEffect(() => { onCrawl?.(shown === Infinity, skip); });
  const els = { box: useRef<HTMLDivElement>(null), tab: useRef<HTMLDivElement>(null), look: useRef<HTMLDivElement>(null),
    text: useRef<HTMLParagraphElement>(null), side: useRef<HTMLParagraphElement>(null) };
  const tb = layout.textbox, d = layout.dialogue, nb = layout.namebox;

  // the game's place and look, and (opening / closing) the side Preview's; CSS properties, in px (`--fill` in %)
  const game = {
    box: { left: tb.x, top: tb.y, width: tb.w, height: tb.h },
    look: { "--bw": LOOK.bw, "--br": LOOK.br, "--fill": LOOK.fill, "--tile-w": 120 * LOOK.tile, "--tile-h": 72 * LOOK.tile },
    tab: {
      left: nb.x - tb.x, top: nb.bottom - tb.y, "--tab-clip": nb.bottom - tb.y, "font-size": layout.name.size, "line-height": layout.name.line,
      "--tab-r": LOOK.tabR, "--tab-minw": nb.minW, "--tab-pt": nb.pad.t, "--tab-pr": nb.pad.r, "--tab-pb": nb.pad.b, "--tab-pl": nb.pad.l,
    },
  };
  const was = from && {
    box: { left: from.x, top: from.y, width: from.w, height: from.h },
    look: { "--bw": from.bw, "--br": from.br, "--fill": 100, "--tile-w": from.tileW, "--tile-h": from.tileH },
    tab: {
      left: from.tabX, top: from.tabTop, "--tab-clip": from.tabTop, "font-size": from.tabSize, "line-height": from.tabLine,
      "--tab-r": from.tabR, "--tab-minw": 0, "--tab-pt": from.tabPadT, "--tab-pr": from.tabPadR, "--tab-pb": from.tabPadB, "--tab-pl": from.tabPadL,
    },
  };
  // where each text sits (in the box) and its size: the game's, the side's
  const gt = { x: tb.pad.l, y: tb.pad.t, size: d.size }, st = from && { x: from.textX, y: from.textY, size: from.size };

  // every frame of the morph, from the one progress value (so it all ends together, with the stage)
  const vals = useRef({ game, was, gt, st });
  vals.current = { game, was, gt, st };
  useLayoutEffect(() => {
    if (!p || !from) return;
    const apply = (v: number) => {
      const { game, was, gt, st } = vals.current;
      if (!was || !st) return;
      for (const k of ["box", "tab", "look"] as const) {
        const el = els[k].current;
        if (!el) continue;
        const a = was[k] as Record<string, number>, b = game[k] as Record<string, number>;
        for (const prop in b) el.style.setProperty(prop, `${a[prop] + (b[prop] - a[prop]) * v}${prop === "--fill" ? "%" : "px"}`);
      }
      // both texts go along the same path, each scaled from its own size
      const x = st.x + (gt.x - st.x) * v, y = st.y + (gt.y - st.y) * v, size = st.size + (gt.size - st.size) * v;
      const fade = Math.min(1, Math.max(0, (v - 0.3) / 0.4)), ease = fade * fade * (3 - 2 * fade);
      const place = (el: HTMLElement | null, at: { x: number; y: number; size: number }, opacity: number) => {
        if (!el) return;
        el.style.transform = v === 1 && at === gt ? "" : `translate(${x - at.x}px, ${y - at.y}px) scale(${size / at.size})`;
        el.style.opacity = `${opacity}`;
        el.style.visibility = opacity ? "" : "hidden";
      };
      place(els.text.current, gt, ease);
      place(els.side.current, st, 1 - ease);
    };
    apply(p.get());
    return p.on("change", apply);
  });   // eslint-disable-line react-hooks/exhaustive-deps -- every render: the elements and values may have changed

  const speaker = say?.who ? characterOf(manifest, say.who) : null;
  const lk = say?.who ? boxLook(manifest, speaker?.box ? say.who : null) : boxLook(manifest, pov);
  const style = { "--char": lk.color, "--pattern": lk.pattern ? `url(${lk.pattern})` : "none" } as CSSProperties;
  if (!say) return null;

  // morphing: the styles above are set every frame instead
  const css = (k: keyof typeof game) => (from && p ? undefined : Object.fromEntries(
    Object.entries(game[k]).map(([prop, n]) => [prop.startsWith("--") ? prop : prop.replace(/-(.)/g, (_, c: string) => c.toUpperCase()), `${n}${prop === "--fill" ? "%" : "px"}`])) as CSSProperties);
  const tabCss: CSSProperties = {
    ...textCss(layout.name), fontSize: undefined, lineHeight: undefined, color: undefined, marginBottom: 0, minWidth: "var(--tab-minw)",
    padding: "var(--tab-pt) var(--tab-pr) var(--tab-pb) var(--tab-pl)", borderRadius: "var(--tab-r) var(--tab-r) 0 0",
  };
  return (
    <div ref={els.box} className="absolute z-[5]" style={{ ...style, ...css("box") }}>
      {/* cut at the box's top edge (`--tab-clip` above the tab's bottom): the box is see-through here, so a tab ducking
          away on a speaker change would show through it; it slides into a slot instead */}
      <div ref={els.tab} className="absolute flex items-end"
        style={{ translate: "0 -100%", clipPath: "inset(-200px -200px var(--tab-clip) -200px)", ...css("tab") }}>
        {speaker && <SayTab id={say.who!} name={speaker.name} color={speaker.color ?? lk.color} className="text-center" style={tabCss} />}
        {say.who && !speaker && <span className="say-tab text-coral" style={tabCss}>{say.who}?</span>}
      </div>
      {/* the box's look under the text (its border inside the box, like the game's frame) */}
      <div ref={els.look} className="say-box" style={{ position: "absolute", inset: 0, ...css("look") }} />
      <p ref={els.text} className="absolute m-0 origin-top-left whitespace-pre-wrap"
        style={{ ...textCss(d), left: gt.x, top: gt.y, width: tb.w - tb.pad.l - tb.pad.r }}>
        <Crawled beats={beats} shown={shown} />
      </p>
      {from && p && (
        <p ref={els.side} aria-hidden className="say-text absolute m-0 origin-top-left whitespace-pre-wrap"
          style={{ left: from.textX, top: from.textY, width: from.textW, fontFamily: from.font, fontWeight: from.weight, fontSize: from.size,
            lineHeight: `${from.line}px`, WebkitTextStrokeWidth: from.stroke }}>
          <Crawled beats={beats} shown={shown} />
        </p>
      )}
    </div>
  );
}

/** The choice screen: the game's buttons stacked around its y, centred, at its width and padding. `onPick`: a click. */
export function GameChoices({ choices, layout, onPick }: { choices: Choices; layout: GameLayout; onPick?: (line: number) => void }) {
  const c = layout.choice;
  return (
    <div className="absolute z-[5] flex flex-col" style={{ left: (layout.w - c.w) / 2, top: c.y, width: c.w, gap: c.spacing, translate: "0 -50%" }}>
      {choices.items.map(it => (
        <button key={it.line} type="button" onClick={e => { e.stopPropagation(); onPick?.(it.line); }}
          className="rounded-[26px] bg-ink/85 ring-4 ring-paper/25 ring-inset transition-colors hover:ring-paper/60 hover:!text-(--hover)"
          style={{ ...textCss(c.text), width: c.w, padding: `${c.pad.t}px ${c.pad.r}px ${c.pad.b}px ${c.pad.l}px`, textAlign: c.text.xalign === 0.5 ? "center" : c.text.xalign > 0.5 ? "right" : "left", "--hover": c.hover } as CSSProperties}>
          {it.text}
        </button>
      ))}
    </div>
  );
}
