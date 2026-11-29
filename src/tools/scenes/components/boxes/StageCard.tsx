import { useEffect, useLayoutEffect, useMemo, useRef, useState, type CSSProperties, type ReactNode } from "react";
import { createPortal } from "react-dom";
import { Maximize2, Minimize2 } from "lucide-react";
import { IconButton } from "@/shared/ui/icon-button";
import { expand, rise, slideOut } from "@/shared/ui/flair";
import { AnimatePresence, m } from "@/shared/ui/motion";
import { useMorph } from "@/shared/ui/use-morph";
import { cn } from "@/shared/lib/utils";
import type { Box } from "../../lib/blocks";
import { worst } from "../../lib/fixes";
import { setStmt } from "../../lib/ops";
import { describe, formatStmt, isEditable, stmtHint, validStmt, type Stmt } from "../../lib/statements";
import { idAt, useSceneUi } from "../../lib/ui";
import { follow, stageBefore, useBox, type ListLayout } from "./context";
import { problemsOf } from "./kinds";
import { Fields } from "./fields";
import { Acts, Problems, useMoves } from "./List";
import { look } from "../../lib/look";
import type { Stage } from "../../lib/stage";
import type { Manifest } from "@/shared/lib/game";
import { CardFoot } from "./card/parts";
import { bgTitle, usePlaceMeta, usePlaces } from "../../lib/bgNames";
import { onCardKeys } from "./card/keys";

type StmtBox = Extract<Box, { kind: "stmt" }>;

/** A stage change (background, sprite, music, POV, date, a jump …) as a small pill. Click it and it opens in place:
 *  every change is written right away (Ctrl+Z undoes it), Done or Esc closes it. */
export function StageCard({ box: b, prev, next }: { box: StmtBox; prev: Box | null; next: Box | null; layout: ListLayout }) {
  const c = useBox();
  const id = idAt(c.view, b.from);
  const open = useSceneUi(s => s.openCard === id);
  const moves = useMoves(b, prev, next);
  const before = stageBefore(c, b.from);
  const d = useNamed(describe(b.stmt, before, c.manifest), b.stmt, c.manifest);
  const probs = problemsOf(c, b);
  const bad = worst(probs);
  const editable = isEditable(b.stmt);
  const tint = b.stmt.kind === "show" || b.stmt.kind === "hide" ? b.stmt.tag : b.stmt.kind === "pov" ? b.stmt.who : null;
  const style = tint ? ({ "--whoL": look(c.manifest, tint).legible } as CSSProperties) : undefined;
  // the large view: the same form over the whole script column (more room for a grid), the preview still beside it
  // "auto": background and character cards open in the large view (the grids need the room), the rest small; the
  // buttons set it by hand until the card closes
  const [view, setView] = useState<"auto" | "big" | "small">("auto");
  const big = open && (view === "big" || (view === "auto" && (b.stmt.kind === "scene" || b.stmt.kind === "show")));
  // reset while rendering the close (not in an effect: a second render mid-morph would make useMorph keep the
  // half-shrunk size as the one to open from next time, and the next open wouldn't morph)
  if (!open && view !== "auto") setView("auto");
  const close = () => useSceneUi.setState({ openCard: null });
  // Three views, and every way between them is one motion straight from where it is to where it goes:
  //   pill <-> card          the card morphs (useMorph), the form rises in / fades out
  //   pill / card -> large   the large view grows out of the pill or the card
  //   large -> pill / card   the large view slides out at the bottom (a sheet and a pill can't morph into each
  //                          other), showing the card already as it ends up
  // While the large view is up the card behind it is a pill, so the large view always covers the switch: the card
  // snaps to what comes next underneath (no morph: the key below only tells open from closed) and the large view
  // grows from that or slides away off it.
  const cardRef = useRef<HTMLDivElement>(null);
  useMorph(cardRef, open ? "open" : "closed");
  const shown = open && !big;   // the card itself is open (not a pill)
  // the large view sliding away, to the pill ("close") or the card ("small"); it stays up until it's gone. To the
  // card, the card opens first (underneath, while the view still covers it); to the pill, the card is one already,
  // so it slides at once and the card closes after (no wait for that render before it moves)
  const [out, setOut] = useState<false | "close" | "small">(false);
  const leave = (to: "close" | "small") => { if (out) return; setOut(to); if (to === "small") setView("small"); };
  const gone = () => {
    if (out === "close") close();
    bigFrom.current = null;
    setOut(false);
    cardRef.current?.querySelector<HTMLElement>("[data-card]")?.focus({ preventScroll: true });
  };
  // what the large view grows out of: the card when asked from it (it's a pill by the time the view is placed),
  // else the pill as it is
  const bigFrom = useRef<Grown | null>(null);
  const goBig = () => { bigFrom.current = grownOf(cardRef.current); setView("big"); };
  // the large view's form, kept as the same element while it leaves: a background form takes ~150 ms to render, and
  // the slide would wait for that before it moves
  const latestLeave = useRef(leave);
  latestLeave.current = leave;
  const bigForm = useMemo(() => <CardForm key={b.from} box={b} onDone={() => latestLeave.current("close")} />, [b]);

  return (
    <div className={cn("bx-stage", shown && "bx-open")} data-line={b.from} data-from={b.from} data-to={b.to}>
      <div ref={cardRef} className={cn("bx-box bx-card", bad === "info" && "bx-missing", bad === "error" && "bx-error", bad === "warning" && "bx-warning")} style={style}
        title={bad === "info" ? probs.map(p => p.message).join("\n") : undefined}>
        <button type="button" className="bx-card-head" data-card
          onFocus={() => follow(c.view, b.from)}
          onClick={() => { if (!out && editable) useSceneUi.setState({ openCard: open ? null : id }); }}
          onKeyDown={e => {
            if (e.altKey && (e.key === "ArrowUp" || e.key === "ArrowDown")) { e.preventDefault(); (e.key === "ArrowUp" ? moves.up : moves.down)?.(); }
            if (e.key === "Escape" && shown) close();
          }}>
          <d.ico strokeWidth={2.25} />
          <span className="bx-card-title">{d.title}</span>
          {d.detail && <span className="bx-card-detail">{d.detail}</span>}
          {shown && <Was x={b.stmt} before={before} m={c.manifest} />}
        </button>
        <AnimatePresence mode="popLayout" initial={false}>
          {shown && (
            <m.div key="form" exit={{ opacity: 0, transition: { duration: 0.12 } }}>
              {/* back from the large view it's already there under it (no rise after the view is gone) */}
              <CardForm key={b.from} box={b} onDone={close} still={!!out} />
            </m.div>
          )}
        </AnimatePresence>
        {(big || out) && (
          <BigView anchor={cardRef} from={bigFrom.current} leaving={!!out} onGone={gone}
            onSmall={() => leave("small")} onClose={() => leave("close")}
            head={<><d.ico className="h-4 w-4" /><span className="bx-card-title">{d.title}</span>{d.detail && <span className="bx-card-detail">{d.detail}</span>}</>}>
            {bigForm}
          </BigView>
        )}
        <Acts box={b} prev={prev} next={next}>
          {open && !big && <IconButton icon={Maximize2} size="sm" label="Large view" onClick={goBig} />}
        </Acts>
      </div>
      {!shown && <Problems list={probs} />}
    </div>
  );
}

function CardForm({ box: b, onDone, still }: { box: StmtBox; onDone: () => void; still?: boolean }) {
  const c = useBox();
  const script = useSceneUi(s => s.script)!;
  const [x, setX] = useState<Stmt>(b.stmt);
  const set = (patch: Partial<Stmt>) => setX(v => ({ ...v, ...patch }) as Stmt);
  const form = useRef<HTMLDivElement>(null);
  useLayoutEffect(() => { if (form.current && !still) rise(form.current.children); }, []);   // eslint-disable-line react-hooks/exhaustive-deps
  // written as soon as it's valid Ren'Py
  useEffect(() => {
    if (validStmt(x) && formatStmt(x) !== formatStmt(b.stmt)) setStmt(c.view, b.from, x);
  }, [x]);   // eslint-disable-line react-hooks/exhaustive-deps
  return (
    <div ref={form} className="bx-card-form flex flex-col gap-3.5 px-4 pb-3.5 pt-1.5"
      onKeyDown={e => {
        // Escape in the search clears it first (it marks the key as handled)
        if (e.key === "Escape") { e.stopPropagation(); if (!e.defaultPrevented) onDone(); return; }
        // Enter in a field marked data-enter-done (the pause's seconds) is done
        if (e.key === "Enter" && (e.target as HTMLElement).matches("[data-enter-done]")) { e.preventDefault(); onDone(); return; }
        onCardKeys(e);
      }}>
      <Fields x={x} set={set} cast={c.cast} m={c.manifest} stage={stageBefore(c, b.from)} script={script} line={b.from} />
      <CardFoot keys={KEYS[x.kind] ?? KEYS.default} onDone={onDone}
        note={!validStmt(x) && formatStmt(x) !== formatStmt(b.stmt) && <span className="font-talk text-sm text-coral">Not written yet: {stmtHint(x)}</span>} />
      <Problems list={problemsOf(c, b)} />
    </div>
  );
}

/** The keys each card's foot lists. */
const KEYS: Record<string, string[]> = {
  scene: ["[Type] filter", "[←] [→] [↑] [↓] move", "[Enter] pick", "[Esc] close"],
  show: ["[Type] filter", "[1]–[9] expression", "[←] [→] [↑] [↓] move", "[Enter] pick", "[Esc] close"],
  play: ["[Type] filter", "[↑] [↓] move", "[Space] listen", "[Enter] pick", "[Esc] close"],
  time: ["[←] [→] 5 min", "[Shift] + [←] [→] 1 hour", "[Esc] close"],
  date: ["[Esc] close"],
  default: ["[Esc] close"],
};

/** A background card names its image by the place's given name ("Satoru's House · night") when it has one. */
function useNamed(d: ReturnType<typeof describe>, x: Stmt, m: Manifest | null) {
  const places = usePlaces(m);
  const meta = usePlaceMeta(s => s.items);
  useEffect(usePlaceMeta.ensure, []);
  if (x.kind !== "scene") return d;
  const title = bgTitle(places, meta, x.image);
  return title ? { ...d, detail: [title, x.with].filter(Boolean).join(" · ") } : d;
}

function Was({ x, before, m }: { x: Stmt; before: Stage; m: Manifest | null }) {
  const places = usePlaces(m);
  const meta = usePlaceMeta(s => s.items);
  const w = wasOf(x, before, m);
  if (!w) return null;
  return <span className="bx-card-was">← {(x.kind === "scene" && bgTitle(places, meta, w)) || w}</span>;
}

/** What a card's statement replaces on stage, for its head ("← Classroom evening"); null when there's nothing to say. */
function wasOf(x: Stmt, before: Stage, m: Manifest | null): string | null {
  switch (x.kind) {
    case "scene": return before.background && before.background !== x.image ? before.background : null;
    case "show": {
      const old = before.sprites.find(s => s.tag === x.tag);
      return old ? [old.attrs.join(" "), old.at && x.at && old.at !== x.at ? old.at : null].filter(Boolean).join(" · ") || null : null;
    }
    case "play": return before.music && before.music !== x.name ? before.music : null;
    case "time": return before.time && before.time !== x.time ? before.time : null;
    case "date": return before.date && before.date !== x.date ? [before.date, before.time].filter(Boolean).join(" ") : null;
    case "pov": return before.pov && before.pov !== x.who ? look(m, before.pov).name : null;
    default: return null;
  }
}

type Grown = { rect: DOMRect; r: string; bg: string };
const grownOf = (el: HTMLElement | null): Grown | null => {
  if (!el) return null;
  const cs = getComputedStyle(el);
  return { rect: el.getBoundingClientRect(), r: cs.borderTopLeftRadius, bg: cs.backgroundColor };
};

/** The open card's form over the whole script column (the column that scrolls the boxes), until made small again. It
 *  grows out of `from` (else the card as it is) once placed. `leaving`: the card behind has already become what comes
 *  next (the pill, or the open card), so it slides out at the bottom off it, then `onGone`. */
function BigView({ anchor, from, leaving, onGone, head, onSmall, onClose, children }: {
  anchor: React.RefObject<HTMLElement | null>; from: Grown | null; leaving: boolean; onGone: () => void;
  head: ReactNode; onSmall: () => void; onClose: () => void; children: ReactNode;
}) {
  const [rect, setRect] = useState<DOMRect | null>(null);
  const ref = useRef<HTMLDivElement>(null);
  // grows once it's placed
  const grown = useRef(false);
  useLayoutEffect(() => {
    if (!rect || grown.current || !ref.current) return;
    grown.current = true;
    const f = from ?? grownOf(anchor.current);
    if (f) void expand(ref.current, f);
  }, [rect]);   // eslint-disable-line react-hooks/exhaustive-deps
  // slides away once the card behind is what comes next
  const gone = useRef(onGone);
  gone.current = onGone;
  useLayoutEffect(() => {
    if (!leaving) return;
    if (!ref.current) return gone.current();
    void slideOut(ref.current).then(() => gone.current());
  }, [leaving]);   // eslint-disable-line react-hooks/exhaustive-deps
  // Esc with the focus outside the form (the form's own Esc stops there)
  const esc = useRef(onClose);
  esc.current = onClose;
  useEffect(() => {
    const on = (e: KeyboardEvent) => { if (e.key === "Escape" && !e.defaultPrevented) esc.current(); };
    window.addEventListener("keydown", on);
    return () => window.removeEventListener("keydown", on);
  }, []);
  useLayoutEffect(() => {
    let el: HTMLElement | null = anchor.current;
    while (el && !(el.scrollHeight > el.clientHeight && /auto|scroll/.test(getComputedStyle(el).overflowY))) el = el.parentElement;
    const measure = () => setRect((el ?? document.body).getBoundingClientRect());
    measure();
    const ro = new ResizeObserver(measure);
    if (el) ro.observe(el);
    window.addEventListener("resize", measure);
    return () => { ro.disconnect(); window.removeEventListener("resize", measure); };
  }, [anchor]);
  if (!rect) return null;
  return createPortal(
    <div ref={ref} className="bx-big" style={{ left: rect.left, top: rect.top, width: rect.width, height: rect.height, pointerEvents: leaving ? "none" : undefined }}>
      <div className="bx-big-head">
        {head}
        <IconButton icon={Minimize2} size="sm" label="Back in the script" className="ml-auto" onClick={onSmall} />
      </div>
      <div className="bx-big-body">{children}</div>
    </div>,
    document.body,
  );
}
