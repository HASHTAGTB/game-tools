import {
  useEffect,
  useEffectEvent,
  useLayoutEffect,
  useRef,
  useState,
  type CSSProperties,
  type ReactNode,
  type RefObject,
} from "react";
import { createPortal } from "react-dom";
import { Maximize2, Minimize2 } from "lucide-react";
import { IconButton } from "@game-tools/ui/icon-button";
import { expand, rise } from "@game-tools/ui/flair";
import { AnimatePresence, m } from "@game-tools/ui/motion";
import { useMorph } from "@game-tools/ui/use-morph";
import { cn } from "@game-tools/ui/cn";
import type { Box } from "../../lib/blocks";
import { worst } from "../../lib/fixes";
import { setStmt } from "../../lib/ops";
import {
  describe,
  formatStmt,
  isEditable,
  stmtHint,
  validStmt,
  type Stmt,
} from "../../lib/statements";
import { idAt, useSceneUi } from "../../lib/ui";
import { follow, stageBefore, useBox, type ListLayout } from "./context";
import { problemsOf } from "./kinds";
import { Fields } from "./fields";
import { Acts, Problems, useMoves } from "./acts";
import { look } from "../../lib/look";
import type { Stage } from "../../lib/stage";
import type { Manifest } from "@/shared/lib/manifest";
import { CardFoot } from "./card/parts";
import { bgTitle, usePlaceMeta, usePlaces } from "../../lib/bgNames";
import { onCardKeys } from "./card/keys";

type StmtBox = Extract<Box, { kind: "stmt" }>;

const BAD_CLASS = { info: "bx-missing", error: "bx-error", warning: "bx-warning" } as const;

/** The character whose colour tints the card (shown, hidden, whose thoughts). */
function tintOf(x: Stmt) {
  if (x.kind === "show" || x.kind === "hide") return x.tag;
  return x.kind === "pov" ? x.who : null;
}

function tintStyle(x: Stmt, m: Manifest | null) {
  const tint = tintOf(x);
  return tint ? ({ "--whoL": look(m, tint).legible } as CSSProperties) : undefined;
}

/** What the card's morph follows: closed (a pill), open, or the stand-in line of the large view. */
const shapeOf = (open: boolean, big: boolean) => {
  if (!open) return "closed";
  return big ? "big" : "open";
};

/** A card with only missing files: they're its tooltip. */
const missingTitle = (bad: ReturnType<typeof worst>, probs: { message: string }[]) =>
  bad === "info" ? probs.map((p) => p.message).join("\n") : undefined;

/** The large view's head. */
function BigHead({ d }: { d: ReturnType<typeof describe> }) {
  return (
    <>
      <d.ico className="h-4 w-4" />
      <span className="bx-card-title">{d.title}</span>
      {d.detail && <span className="bx-card-detail">{d.detail}</span>}
    </>
  );
}

/** The large view: the same form over the whole script column (more room for a grid), the preview still beside it.
 *  Background and character cards open in it (the grids need the room), the rest small. */
function useBigView(x: Stmt, open: boolean, cardRef: RefObject<HTMLDivElement | null>) {
  const startBig = x.kind === "scene" || x.kind === "show";
  const [big, setBig] = useState(startBig);
  // where the large view grows out of: the card as it was when asked (before its form gives way to the stand-in)
  const bigFrom = useRef<Grown | null>(null);
  useEffect(() => {
    if (!open) {
      setBig(startBig);
      bigFrom.current = null;
    }
  }, [open, startBig]);
  const goBig = () => {
    bigFrom.current = grownOf(cardRef.current);
    setBig(true);
  };
  return { big, setBig, bigFrom, goBig };
}

/** The card's head: what it does, and (open) what it replaces. Click opens or closes it, Alt+↑/↓ moves it. */
function CardHead({
  b,
  d,
  open,
  onToggle,
  onMove,
  onClose,
}: {
  b: StmtBox;
  d: ReturnType<typeof describe>;
  open: boolean;
  onToggle: () => void;
  onMove: (up: boolean) => void;
  onClose: () => void;
}) {
  const c = useBox();
  return (
    <button
      type="button"
      className="bx-card-head"
      data-card
      onFocus={() => follow(c.view, b.from)}
      onClick={onToggle}
      onKeyDown={(e) => {
        if (e.altKey && (e.key === "ArrowUp" || e.key === "ArrowDown")) {
          e.preventDefault();
          onMove(e.key === "ArrowUp");
        }
        if (e.key === "Escape" && open) onClose();
      }}
    >
      <d.ico strokeWidth={2.25} />
      <span className="bx-card-title">{d.title}</span>
      {d.detail && <span className="bx-card-detail">{d.detail}</span>}
      {open && <Was x={b.stmt} before={stageBefore(c, b.from)} m={c.manifest} />}
    </button>
  );
}

/** A stage change (background, sprite, music, POV, date, a jump …) as a small pill. Click it and it opens in place:
 *  every change is written right away (Ctrl+Z undoes it), Done or Esc closes it. */
export function StageCard({
  box: b,
  prev,
  next,
}: {
  box: StmtBox;
  prev: Box | null;
  next: Box | null;
  layout: ListLayout;
}) {
  const c = useBox();
  const id = idAt(c.view, b.from);
  const open = useSceneUi((s) => s.openCard === id);
  const moves = useMoves(b, prev, next);
  const before = stageBefore(c, b.from);
  const d = useNamed(describe(b.stmt, before, c.manifest), b.stmt, c.manifest);
  const probs = problemsOf(c, b);
  const bad = worst(probs);
  const close = () => useSceneUi.setState({ openCard: null });
  const cardRef = useRef<HTMLDivElement>(null);
  const { big, setBig, bigFrom, goBig } = useBigView(b.stmt, open, cardRef);
  // opening and closing: the pill morphs into the card and back (the form fades out while it shrinks); back from the
  // large view the card morphs from its stand-in line to the form again
  useMorph(cardRef, shapeOf(open, big));

  return (
    <div
      className={cn("bx-stage", open && "bx-open")}
      data-line={b.from}
      data-from={b.from}
      data-to={b.to}
    >
      <div
        ref={cardRef}
        className={cn("bx-box bx-card", bad && BAD_CLASS[bad])}
        style={tintStyle(b.stmt, c.manifest)}
        title={missingTitle(bad, probs)}
      >
        <CardHead
          b={b}
          d={d}
          open={open}
          onToggle={() => isEditable(b.stmt) && useSceneUi.setState({ openCard: open ? null : id })}
          onMove={(up) => (up ? moves.up : moves.down)?.()}
          onClose={close}
        />
        <AnimatePresence mode="popLayout" initial={false}>
          {open && (
            <m.div key="form" exit={{ opacity: 0, transition: { duration: 0.12 } }}>
              {big ? (
                <p className="px-4 pb-3 pt-1 font-talk text-sm text-taupe">
                  Open in the large view.
                </p>
              ) : (
                <CardForm key={b.from} box={b} onDone={close} />
              )}
            </m.div>
          )}
        </AnimatePresence>
        {open && big && (
          <BigView
            anchor={cardRef}
            from={bigFrom.current}
            onSmall={() => setBig(false)}
            onClose={close}
            head={<BigHead d={d} />}
          >
            {(leave) => <CardForm key={b.from} box={b} onDone={() => leave(close)} />}
          </BigView>
        )}
        <Acts box={b} prev={prev} next={next}>
          {open && !big && (
            <IconButton icon={Maximize2} size="sm" label="Large view" onClick={goBig} />
          )}
        </Acts>
      </div>
      {!open && <Problems list={probs} />}
    </div>
  );
}

function CardForm({ box: b, onDone }: { box: StmtBox; onDone: () => void }) {
  const c = useBox();
  const script = useSceneUi((s) => s.script)!;
  const [x, setX] = useState<Stmt>(b.stmt);
  const set = (patch: Partial<Stmt>) => setX((v) => ({ ...v, ...patch }) as Stmt);
  const form = useRef<HTMLDivElement>(null);
  useLayoutEffect(() => {
    if (form.current) rise(form.current.children);
  }, []);
  // written as soon as it's valid Ren'Py
  const write = useEffectEvent((s: Stmt) => {
    if (validStmt(s) && formatStmt(s) !== formatStmt(b.stmt)) setStmt(c.view, b.from, s);
  });
  useEffect(() => write(x), [x]);
  return (
    <div
      ref={form}
      className="bx-card-form flex flex-col gap-3.5 px-4 pb-3.5 pt-1.5"
      onKeyDown={(e) => {
        // Escape in the search clears it first (it marks the key as handled)
        if (e.key === "Escape") {
          e.stopPropagation();
          if (!e.defaultPrevented) onDone();
          return;
        }
        // Enter in a field marked data-enter-done (the pause's seconds) is done
        if (e.key === "Enter" && (e.target as HTMLElement).matches("[data-enter-done]")) {
          e.preventDefault();
          onDone();
          return;
        }
        onCardKeys(e);
      }}
    >
      <Fields
        x={x}
        set={set}
        cast={c.cast}
        m={c.manifest}
        stage={stageBefore(c, b.from)}
        script={script}
        line={b.from}
      />
      <CardFoot
        keys={KEYS[x.kind] ?? KEYS.default}
        onDone={onDone}
        note={
          !validStmt(x) &&
          formatStmt(x) !== formatStmt(b.stmt) && (
            <span className="font-talk text-sm text-coral">Not written yet: {stmtHint(x)}</span>
          )
        }
      />
      <Problems list={problemsOf(c, b)} />
    </div>
  );
}

/** The keys each card's foot lists. */
const KEYS: Record<string, string[]> = {
  scene: ["[Type] filter", "[←] [→] [↑] [↓] move", "[Enter] pick", "[Esc] close"],
  show: [
    "[Type] filter",
    "[1]–[9] expression",
    "[←] [→] [↑] [↓] move",
    "[Enter] pick",
    "[Esc] close",
  ],
  play: ["[Type] filter", "[↑] [↓] move", "[Space] listen", "[Enter] pick", "[Esc] close"],
  time: ["[←] [→] 5 min", "[Shift] + [←] [→] 1 hour", "[Esc] close"],
  date: ["[Esc] close"],
  default: ["[Esc] close"],
};

/** A background card names its image by the place's given name ("Satoru's House · night") when it has one. */
function useNamed(d: ReturnType<typeof describe>, x: Stmt, m: Manifest | null) {
  const places = usePlaces(m);
  const meta = usePlaceMeta((s) => s.items);
  useEffect(() => usePlaceMeta.ensure(), []);
  if (x.kind !== "scene") return d;
  const title = bgTitle(places, meta, x.image);
  return title ? { ...d, detail: [title, x.with].filter(Boolean).join(" · ") } : d;
}

function Was({ x, before, m }: { x: Stmt; before: Stage; m: Manifest | null }) {
  const places = usePlaces(m);
  const meta = usePlaceMeta((s) => s.items);
  const w = wasOf(x, before, m);
  if (!w) return null;
  return (
    <span className="bx-card-was">← {(x.kind === "scene" && bgTitle(places, meta, w)) || w}</span>
  );
}

/** What a card's statement replaces on stage, for its head ("← Classroom evening"); null when there's nothing to say. */
function wasOf(x: Stmt, before: Stage, m: Manifest | null): string | null {
  switch (x.kind) {
    case "scene":
      return changed(before.background, x.image);
    case "show":
      return spriteWas(x, before);
    case "play":
      return changed(before.music, x.name);
    case "time":
      return changed(before.time, x.time);
    case "date":
      return changed(before.date, x.date) && [before.date, before.time].filter(Boolean).join(" ");
    case "pov": {
      const was = changed(before.pov, x.who);
      return was && look(m, was).name;
    }
    default:
      return null;
  }
}

/** What it was, when there was something and it's different now. */
const changed = (was: string | null, now: string) => (was && was !== now ? was : null);

/** A sprite shown again: its look before, and its place if that changes. */
function spriteWas(x: Extract<Stmt, { kind: "show" }>, before: Stage) {
  const old = before.sprites.find((s) => s.tag === x.tag);
  if (!old) return null;
  const moved = old.at && x.at && old.at !== x.at ? old.at : null;
  return [old.attrs.join(" "), moved].filter(Boolean).join(" · ") || null;
}

type Grown = { rect: DOMRect; r: string; bg: string };
const grownOf = (el: HTMLElement | null): Grown | null => {
  if (!el) return null;
  const cs = getComputedStyle(el);
  return { rect: el.getBoundingClientRect(), r: cs.borderTopLeftRadius, bg: cs.backgroundColor };
};

/** The open card's form over the whole script column (the column that scrolls the boxes), until made small again. It
 *  grows out of the card (`from`) and shrinks back into it, also when closed from inside (`children` gets `leave`). */
function BigView({
  anchor,
  from,
  head,
  onSmall,
  onClose,
  children,
}: {
  anchor: React.RefObject<HTMLElement | null>;
  from: Grown | null;
  head: ReactNode;
  onSmall: () => void;
  onClose: () => void;
  children: (leave: (then: () => void) => void) => ReactNode;
}) {
  const [rect, setRect] = useState<DOMRect | null>(null);
  const ref = useRef<HTMLDivElement>(null);
  const leaving = useRef(false);
  const leave = (then: () => void) => {
    const to = grownOf(anchor.current);
    if (leaving.current) return;
    if (!to || !ref.current) return then();
    leaving.current = true;
    void expand(ref.current, to, true).then(then);
  };
  const latest = useRef(leave);
  latest.current = leave;
  // grows once it's placed
  const grown = useRef(false);
  const growFrom = useEffectEvent(() => from ?? grownOf(anchor.current));
  useLayoutEffect(() => {
    if (!rect || grown.current || !ref.current) return;
    grown.current = true;
    const f = growFrom();
    if (f) void expand(ref.current, f);
  }, [rect]);
  // Esc with the focus outside the form (the form's own Esc stops there)
  useEffect(() => {
    const esc = (e: KeyboardEvent) => {
      if (e.key === "Escape" && !e.defaultPrevented) latest.current(onClose);
    };
    window.addEventListener("keydown", esc);
    return () => window.removeEventListener("keydown", esc);
  }, [onClose]);
  useLayoutEffect(() => {
    let el: HTMLElement | null = anchor.current;
    while (
      el &&
      !(el.scrollHeight > el.clientHeight && /auto|scroll/.test(getComputedStyle(el).overflowY))
    )
      el = el.parentElement;
    const measure = () => setRect((el ?? document.body).getBoundingClientRect());
    measure();
    const ro = new ResizeObserver(measure);
    if (el) ro.observe(el);
    window.addEventListener("resize", measure);
    return () => {
      ro.disconnect();
      window.removeEventListener("resize", measure);
    };
  }, [anchor]);
  if (!rect) return null;
  return createPortal(
    <div
      ref={ref}
      className="bx-big"
      style={{ left: rect.left, top: rect.top, width: rect.width, height: rect.height }}
    >
      <div className="bx-big-head">
        {head}
        <IconButton
          icon={Minimize2}
          size="sm"
          label="Back in the script"
          className="ml-auto"
          onClick={() => leave(onSmall)}
        />
      </div>
      <div className="bx-big-body">{children(leave)}</div>
    </div>,
    document.body,
  );
}
