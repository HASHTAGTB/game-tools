import { memo, useRef, type CSSProperties, type Ref } from "react";
import { cn } from "@game-tools/ui/cn";
import { useMorph } from "@game-tools/ui/use-morph";
import { useWash } from "@game-tools/ui/use-wash";
import type { Box } from "../../lib/blocks";
import { look } from "../../lib/look";
import { membersOf, parseArgs, type MsgArgs } from "../../lib/phone";
import { useSceneUi } from "../../lib/ui";
import { follow, phoneLook, stageBefore, useBox, type BoxCtx, type ListLayout } from "./context";
import { problemsOf } from "./kinds";
import { Acts, Problems } from "./acts";
import { MessageActs, MessageTop, Pills } from "./PhoneParts";
import { BraceMenu } from "./TextTools";
import { useSayEditor } from "./useSayEditor";

type Say = Extract<Box, { kind: "say" }>;

/** A line someone says (a tinted box, their name in the margin) or narration (an outlined box). In a chat, a message
 *  is a bubble (the POV character's on the right), its name still in the margin, with what the phone shows of it: the
 *  message it replies to, its photos, "typing…" first, the reactions it gets. Both are one component, so a line that
 *  becomes a message (Tab) keeps its text and caret, and the new speaker's colour washes over it. Typing in it:
 *  ./useSayEditor.ts. */
type NameLook = ReturnType<typeof look>;

/** What the box shows, worked out from the line and the stage before it. */
function sayModel(c: BoxCtx, b: Say, prev: Box | null, chat: boolean) {
  const { manifest } = c;
  const stage = stageBefore(c, b.from);
  const ext = b.who === "extend";
  // `extend` goes on in the voice of the line before: their colours (or narration's), "…" for a name
  const said = ext ? stage.speaker : b.who;
  const w = said ? look(manifest, said) : null;
  const pov = stage.pov ? look(manifest, stage.pov) : null;
  const cont = prev?.kind === "say" && (ext || prev.who === b.who);
  // a message on the phone (not narration in a chat)
  const msg = chat && !!b.who && !ext;
  const { args, phone, live, morphKey } = messageModel(c, b, msg);
  const tint = w ?? (chat ? null : pov);
  const style = { "--who": w?.color ?? "transparent", "--whoL": tint?.legible } as CSSProperties;
  // who Tab steps through: in a chat its members, else narration and the scene's cast
  const castHere = chat
    ? (phone && membersOf(manifest, phone.block.head.target)) || c.cast
    : [null, ...c.cast];
  return { said, w, pov, cont, msg, args, phone, live, style, castHere, morphKey };
}

/** A message's arguments and what the phone shows of it (nothing for a line that isn't one). */
function messageModel(c: BoxCtx, b: Say, msg: boolean) {
  if (!msg) return { args: null, phone: null, live: true, morphKey: null };
  const args = parseArgs(b.tail);
  const phone = phoneLook(c, b.from, args.reply);
  return {
    args,
    phone,
    live: !phone?.block.head.log,
    // what changes the bubble's size: a quote, photos, "typing…"
    morphKey: JSON.stringify([args.reply, phone?.target?.line, args.photos, args.typing]),
  };
}

function whoTitle(b: Say, w: NameLook | null, pov: NameLook | null, msg: boolean): string {
  if (b.who === "extend") return `Goes on from the line before${w ? ` (${w.name})` : ""}`;
  if (b.who) return `${w!.name} · click to change who ${msg ? "writes" : "says"} it (Tab)`;
  return `${pov ? `${pov.name}'s narration` : "Narration"} · click to give it a speaker (Tab)`;
}

function whoLabel(b: Say, w: NameLook | null): string {
  if (b.who === "extend") return "…";
  return b.who ? w!.name : "Narration";
}

function placeholder(b: Say, w: NameLook | null, chat: boolean, args: MsgArgs | null): string {
  if (b.who === "extend") return "Goes on…";
  if (!b.who) return "Narration…  ( / to add something else)";
  if (!chat) return `${w!.name} says…`;
  return args?.photos?.length ? "Caption (optional)" : "Message…";
}

function msgClass(b: Say, next: Box | null, pov: string | null, cont: boolean): string {
  const mine = b.who === pov;
  const more = next?.kind === "say" && next.who === b.who;
  return cn("bx-box bx-msg", mine ? "bx-mine" : "bx-theirs", cont && "bx-cont", more && "bx-more");
}

const bubbleClass = (args: MsgArgs, problems: { severity: string }[]) =>
  cn(
    "bx-bub",
    !!args.photos?.length && "bx-has-ph",
    problems.some((p) => p.severity === "error") && "bx-bad",
  );

/** The speaker's name in the margin: click it (or Tab in the text) to change who says the line. */
function WhoButton({
  ref,
  b,
  w,
  pov,
  said,
  msg,
  chat,
}: {
  ref: Ref<HTMLButtonElement>;
  b: Say;
  w: NameLook | null;
  pov: NameLook | null;
  said: string | null;
  msg: boolean;
  chat: boolean;
}) {
  const { manifest } = useBox();
  const known = !b.who || !manifest || w?.known;
  return (
    <button
      ref={ref}
      type="button"
      className={cn("bx-who", !said && "bx-narr-who", !known && "bx-unknown")}
      tabIndex={-1}
      title={whoTitle(b, w, pov, msg)}
      onMouseDown={(e) => e.preventDefault()}
      onClick={(e) =>
        useSceneUi.setState({
          menu: { kind: "speaker", anchor: e.currentTarget, line: b.from, chat },
        })
      }
    >
      {!b.who && <span className="bx-dot" />}
      {whoLabel(b, w)}
    </button>
  );
}

/** Ren'Py options after the text (not a comment). */
function LineOptions({ b }: { b: Say }) {
  if (!b.tail || b.tail.startsWith("#")) return null;
  return (
    <span
      className="bx-tail"
      title="Ren'Py options for this line (edit them in the source view, Ctrl+E)"
    >
      {b.tail}
    </span>
  );
}

export const SayBox = memo(function SayBox({
  box: b,
  prev,
  next,
  layout,
}: {
  box: Say;
  prev: Box | null;
  next: Box | null;
  layout: ListLayout;
}) {
  const c = useBox();
  const { view } = c;
  const stage = stageBefore(c, b.from);
  const chat = layout.chat;
  const { said, w, pov, cont, msg, args, phone, live, style, castHere, morphKey } = sayModel(
    c,
    b,
    prev,
    chat,
  );
  // someone else says it now: their colour washes over the box, their name rolls in
  const boxRef = useRef<HTMLDivElement>(null);
  const bubRef = useRef<HTMLDivElement>(null);
  const whoRef = useRef<HTMLButtonElement>(null);
  useWash(said, msg ? bubRef : boxRef, whoRef);
  // a quote, photos or "typing…" comes or goes: the bubble morphs to its new size
  useMorph(bubRef, morphKey);
  // after the wash and the morph, as it always was: they measure the box before its new text is put in
  const ed = useSayEditor(b, prev, next, layout, castHere);

  const problems = problemsOf(c, b);
  const name = <WhoButton ref={whoRef} b={b} w={w} pov={pov} said={said} msg={msg} chat={chat} />;
  const text = (
    <>
      <div
        ref={ed.ref}
        className="bx-text"
        contentEditable
        suppressContentEditableWarning
        spellCheck
        data-text
        dangerouslySetInnerHTML={ed.first}
        data-ph={placeholder(b, w, chat, args)}
        {...ed.handlers}
        onFocus={() => follow(view, b.from)}
      />
      {ed.brace && <BraceMenu brace={ed.brace} onPick={ed.pick} />}
    </>
  );

  if (msg && args) {
    return (
      <div
        ref={boxRef}
        className={msgClass(b, next, stage.pov, cont)}
        style={style}
        data-line={b.from}
        data-from={b.from}
        data-to={b.to}
        {...ed.bind}
      >
        {name}
        <div ref={bubRef} className={bubbleClass(args, problems)}>
          <MessageTop line={b.from} args={args} target={phone?.target ?? null} live={live} />
          {text}
        </div>
        <Pills reacts={phone?.reacts ?? []} />
        <Problems list={problems} />
        <Acts box={b} prev={prev} next={next}>
          <MessageActs line={b.from} args={args} live={live} />
        </Acts>
      </div>
    );
  }

  return (
    <div
      ref={boxRef}
      className={cn("bx-box bx-say", said ? "bx-dlg" : "bx-narr", { "bx-cont": cont })}
      style={style}
      data-line={b.from}
      data-from={b.from}
      data-to={b.to}
      {...ed.bind}
    >
      {name}
      {text}
      <LineOptions b={b} />
      <Problems list={problems} />
      <Acts box={b} prev={prev} next={next} />
    </div>
  );
});
