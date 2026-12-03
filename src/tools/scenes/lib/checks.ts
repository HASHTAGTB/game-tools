import type { GameCharacter, Manifest } from "@/shared/lib/manifest";
import type { CheckInput } from "./editorState";
import { labelOf, labelsIn } from "./labels";
import { PAIRED, tokenize } from "./renpyText";
import { inScript, suggestLabel, type Line, type Script } from "./script";
import {
  blockAt,
  chatKey,
  chatTitle,
  groupOf,
  membersOf,
  parseArgs,
  parseChatHead,
  phoneIndex,
  priorAt,
  resolveRef,
  type ChatHead,
  type MsgArgs,
  type PhoneIndex,
} from "./phone";
import { EMPTY_STAGE, playScript, type Stage } from "./stage";
import { formatStmt, type Stmt } from "./statements";
import { joinLook, looksOf } from "./sprites";

/** Problems in a scene, in plain words, each on a line and with a fix where there's an obvious one. Things the game
 *  doesn't have yet (a sprite, a background) are only notes: the art often comes later. */

export type Problem = {
  /** 1-based line */
  line: number;
  /** offsets into the line (default: the whole line) */
  from?: number;
  to?: number;
  severity: "error" | "warning" | "info";
  message: string;
  fix?: Fix;
};

/** What a problem's button does. `was`: the line's text when it was checked; the fix only applies while the line still
 *  reads so (the checks run a moment after typing, so line numbers can be old). */
export type Fix =
  /** the line becomes `text` (it may hold several lines) */
  | { kind: "line"; label: string; text: string; was: string }
  /** `text` goes in after the line */
  | { kind: "after"; label: string; text: string; was: string }
  /** `text` goes in at the start of the file */
  | { kind: "start"; label: string; text: string }
  /** define a new character called `name` in the game, then use their variable for the speaker at from–to */
  | { kind: "speaker"; label: string; name: string; was: string };

/** A fix that rewrites line `was` to `text`. */
const lineFix = (label: string, was: string, text: string): Fix => ({
  kind: "line",
  label,
  text,
  was,
});

/** What the checks need: the game's data, and what the editor knows about the other scenes (`CheckInput`). */
type CheckContext = CheckInput & { manifest: Manifest | null };

/** Tags Ren'Py knows (renpy.org/doc/html/text.html). */
const KNOWN_TAGS = new Set([
  ...PAIRED,
  "w",
  "p",
  "nw",
  "fast",
  "image",
  "space",
  "vspace",
  "outlinecolor",
  "alt",
  "noalt",
  "rt",
  "rb",
  "art",
  "done",
  "clear",
]);

function distance(a: string, b: string) {
  const d = Array.from({ length: a.length + 1 }, (_, i) => {
    // oxlint-disable-next-line unicorn/no-new-array -- runs per unknown name: a filled row, not a callback per cell
    const row = new Array<number>(b.length + 1).fill(0);
    row[0] = i;
    return row;
  });
  for (let j = 1; j <= b.length; j++) d[0][j] = j;
  for (let i = 1; i <= a.length; i++)
    for (let j = 1; j <= b.length; j++) {
      d[i][j] = Math.min(
        d[i - 1][j] + 1,
        d[i][j - 1] + 1,
        d[i - 1][j - 1] + (a[i - 1] === b[j - 1] ? 0 : 1),
      );
    }
  return d[a.length][b.length];
}
/** The closest of `options` to `x`, if it's close enough to be a typo. */
function closest(x: string, options: string[]) {
  let best: string | null = null,
    bd = Infinity;
  for (const o of options) {
    const dd = distance(x.toLowerCase(), o.toLowerCase());
    if (dd < bd) {
      bd = dd;
      best = o;
    }
  }
  return best && bd <= Math.max(1, Math.floor(x.length / 4)) ? best : null;
}

/** A display name for a speaker typed as a variable: "frau_tanaka" → "Frau tanaka", "Test" stays. */
const speakerName = (who: string) => {
  const n = who.replaceAll(/_+/g, " ").trim();
  return n.charAt(0).toUpperCase() + n.slice(1);
};

/** What the checks of every line share: the scene's lookups, where problems go, and whether the missing-POV warning
 *  was given yet (once per scene). */
type SceneCheck = {
  out: Problem[];
  m: Manifest | null;
  cx: CheckContext;
  chars: Map<string, GameCharacter>;
  positions: Set<string>;
  transitions: Set<string>;
  ownLabels: Set<string>;
  phone: PhoneIndex;
  povWarned: boolean;
};

/** One line: its number, its text, the stage just before it, and the chat it's a message (or reaction…) in, if any. */
type LineAt = { n: number; text: string; before: Stage; chat: ChatHead | null };

type LineOf<K extends Line["kind"]> = Extract<Line, { kind: K }>;
type StmtOf<K extends Stmt["kind"]> = Extract<Stmt, { kind: K }>;

/** A statement line: where a word of it sits (to mark just that word), and the line with the statement changed. */
type StmtAt = LineAt & {
  at: (word: string) => { from?: number; to?: number };
  rewrite: (next: Stmt) => string;
};

export function checkScene(s: Script, cx: CheckContext): Problem[] {
  const out: Problem[] = [];
  checkLabel(out, s, cx);

  const m = cx.manifest;
  const stages = playScript(s);
  const sc: SceneCheck = {
    out,
    m,
    cx,
    chars: new Map(m?.characters.map((c) => [c.id, c]) ?? []),
    positions: new Set(m?.positions.map((p) => p.name) ?? []),
    transitions: new Set(m?.transitions ?? []),
    ownLabels: labelsIn(s),
    phone: phoneIndex(s, cx.history ?? []),
    povWarned: false,
  };
  let seenLabel = false;

  s.parsed.forEach((p, i) => {
    const n = i + 1;
    if (!p || !inScript(s.layout, n)) return;
    const block = blockAt(sc.phone, n);
    const l: LineAt = {
      n,
      text: s.lines[i],
      before: i > 0 ? stages[i - 1] : EMPTY_STAGE,
      chat: block && n > block.from ? block.head : null,
    };
    if (p.kind === "code" && /^\s*chat\b/.test(l.text)) checkChatLine(sc, l);
    if (p.kind === "label") {
      seenLabel = true;
      return;
    }
    if (seenLabel) checkIndent(out, l, p);
    checkLine(sc, l, p);
  });
  return out;
}

/** A scene needs a label, or nothing can jump to it. */
function checkLabel(out: Problem[], s: Script, cx: CheckContext) {
  if (labelOf(s)) return;
  const { lines, layout } = s;
  const line = Math.max(1, layout.first - 1),
    add = `Add label ${suggestLabel(cx.title)}`,
    text = `label ${suggestLabel(cx.title)}:`;
  out.push({
    line,
    severity: "error",
    message: "The scene has no label, so nothing can jump to it.",
    fix: layout.front
      ? { kind: "after", label: add, text, was: lines[line - 1] }
      : { kind: "start", label: add, text },
  });
}

/** A line starting a chat block (`chat sakari:`). */
function checkChatLine(sc: SceneCheck, l: LineAt) {
  const h = parseChatHead(l.text);
  if (h) checkChatHead(sc.out, l.n, h, sc.m, sc.chars);
  else if (/:\s*$/.test(l.text))
    sc.out.push({
      line: l.n,
      severity: "error",
      message:
        "The game can't read this chat line. Write it like chat sakari: or chat log rin & satoru yesterday:",
    });
}

/** After the label, every line of the scene goes indented under it. */
function checkIndent(out: Problem[], l: LineAt, p: Line) {
  const ind = "indent" in p ? p.indent : null;
  if (p.kind === "blank" || p.kind === "comment" || ind !== 0) return;
  out.push({
    line: l.n,
    severity: "error",
    message: "Lines of a scene go indented under its label.",
    fix: lineFix("Indent it", l.text, `    ${l.text}`),
  });
}

function checkLine(sc: SceneCheck, l: LineAt, p: Line) {
  switch (p.kind) {
    case "bad":
      sc.out.push({ line: l.n, severity: "error", message: p.reason });
      return;
    case "say":
      checkSay(sc, l, p);
      return;
    case "choice":
      checkTags(sc.out, l.n, p.from, l.text.slice(p.from, p.to));
      return;
    case "stmt":
      checkStmt(sc, l, p);
  }
}

// ---------------------------------------------------------------- dialogue

function checkSay(sc: SceneCheck, l: LineAt, p: LineOf<"say">) {
  const { m } = sc;
  if (m && p.who && p.who !== "extend" && !sc.chars.has(p.who)) checkSpeaker(sc, l, p, p.who, m);
  if (!p.who && !l.before.pov && !sc.povWarned && !l.chat) {
    sc.povWarned = true;
    sc.out.push({
      line: l.n,
      severity: "warning",
      message:
        "No point of view is set yet, so the narration has no textbox colour. Add a POV card before it.",
    });
  }
  checkTags(sc.out, l.n, p.from, l.text.slice(p.from, p.to));
  if (l.chat && p.who && p.who !== "extend")
    checkMessage(
      sc.out,
      l.n,
      p.tail,
      p.who,
      l.chat,
      chatTitle(m, l.chat.target),
      m,
      sc.chars,
      sc.phone,
      sc.cx.history !== null,
    );
}

/** A speaker the game doesn't have: a typo (or their name instead of their variable), else a new character. */
function checkSpeaker(sc: SceneCheck, l: LineAt, p: LineOf<"say">, who: string, m: Manifest) {
  const { text } = l;
  const byName = m.characters.find((c) => c.name.toLowerCase() === who.toLowerCase());
  const guess = byName?.id ?? closest(who, [...sc.chars.keys()]);
  sc.out.push({
    line: l.n,
    from: p.indent,
    to: p.indent + who.length,
    severity: "error",
    message: `The game has no character called "${who}".${guess ? ` Did you mean ${guess}?` : ""}`,
    fix: guess
      ? lineFix(
          `Use ${guess}`,
          text,
          text.slice(0, p.indent) + guess + text.slice(p.indent + who.length),
        )
      : {
          kind: "speaker",
          label: `Add ${speakerName(who)} to the game`,
          name: speakerName(who),
          was: text,
        },
  });
}

// ---------------------------------------------------------------- statements

function checkStmt(sc: SceneCheck, l: LineAt, p: LineOf<"stmt">) {
  const x = p.stmt;
  const st: StmtAt = {
    ...l,
    at: (word) => {
      const k = l.text.indexOf(word, p.indent);
      return k < 0 ? {} : { from: k, to: k + word.length };
    },
    rewrite: (next) => l.text.slice(0, p.indent) + formatStmt(next),
  };
  if ("with" in x && x.with && sc.m && !sc.transitions.has(x.with))
    checkTransition(sc, st, x, x.with);
  switch (x.kind) {
    case "scene":
      checkBackground(sc, st, x);
      break;
    case "show":
      checkShow(sc, st, x);
      break;
    case "hide":
      checkHide(sc, st, x);
      break;
    case "play":
      checkMusic(sc, st, x);
      break;
    case "pov":
      checkPov(sc, st, x);
      break;
    case "react":
      checkReact(sc, st, x);
      break;
    case "jump":
    case "call":
      checkJump(sc, st, x);
      break;
  }
}

function checkTransition(sc: SceneCheck, st: StmtAt, x: Stmt, name: string) {
  const guess = closest(name, [...sc.transitions]);
  sc.out.push({
    line: st.n,
    ...st.at(name),
    severity: "error",
    message: `There's no transition called "${name}".${guess ? ` Did you mean ${guess}?` : ""}`,
    ...(guess && {
      fix: lineFix(`Use ${guess}`, st.text, st.rewrite({ ...x, with: guess } as Stmt)),
    }),
  });
}

function checkBackground(sc: SceneCheck, st: StmtAt, x: StmtOf<"scene">) {
  if (sc.m?.media && !sc.m.backgrounds.includes(x.image))
    sc.out.push({
      line: st.n,
      ...st.at(x.image),
      severity: "info",
      message: `The game has no background "${x.image}" yet.`,
    });
}

function checkShow(sc: SceneCheck, st: StmtAt, x: StmtOf<"show">) {
  const shown = st.before.sprites.some((sp) => sp.tag === x.tag);
  if (!shown && !x.at) {
    sc.out.push({
      line: st.n,
      severity: "warning",
      message: `${sc.chars.get(x.tag)?.name ?? x.tag} comes on screen here: say where they stand.`,
      fix: lineFix("Put them in the center", st.text, st.rewrite({ ...x, at: "center" })),
    });
  }
  if (x.at && sc.m) checkPosition(sc, st, x, x.at);
  if (sc.m?.media) checkSprite(sc, st, x, sc.m);
}

/** `at` names a position (a transform) the game defines. */
function checkPosition(sc: SceneCheck, st: StmtAt, x: StmtOf<"show">, at: string) {
  const name = /^(\w+)/.exec(at)![1];
  if (sc.positions.has(name)) return;
  const stripped = name.replace(/^sprite_/, "");
  const guess = sc.positions.has(stripped)
    ? stripped
    : stripped === "default"
      ? "center"
      : closest(name, [...sc.positions]);
  sc.out.push({
    line: st.n,
    ...st.at(at),
    severity: "error",
    message: `There's no position called "${name}".${guess ? ` Did you mean ${guess}?` : ""}`,
    ...(guess && { fix: lineFix(`Use ${guess}`, st.text, st.rewrite({ ...x, at: guess })) }),
  });
}

/** The sprite (the attributes written, or the ones they already show) exists in the game's assets. */
function checkSprite(sc: SceneCheck, st: StmtAt, x: StmtOf<"show">, m: Manifest) {
  const outfits = m.sprites[x.tag];
  const attrs = x.attrs.length
    ? x.attrs
    : (st.before.sprites.find((sp) => sp.tag === x.tag)?.attrs ?? []);
  if (!outfits) {
    sc.out.push({
      line: st.n,
      ...st.at(x.tag),
      severity: "info",
      message: `The game has no sprites for ${sc.chars.get(x.tag)?.name ?? x.tag} yet.`,
    });
    return;
  }
  if (!attrs.length || (outfits[attrs[0]] ?? []).includes(attrs.slice(1).join(" "))) return;
  const looks = looksOf(m, x.tag, attrs[0]);
  const poseOnly =
    attrs.length === 2 &&
    !looks.some((l) => l.expr === attrs[1]) &&
    looks.some((l) => l.pose === attrs[1]);
  sc.out.push({
    line: st.n,
    severity: poseOnly ? "warning" : "info",
    message: poseOnly
      ? `"${attrs[1]}" is a pose, not an expression. Write "${[x.tag, attrs[0], joinLook("", attrs[1])].join(" ")}" (neutral when it has none).`
      : `There's no image "${[x.tag, ...attrs].join(" ")}" yet.`,
  });
}

function checkHide(sc: SceneCheck, st: StmtAt, x: StmtOf<"hide">) {
  if (!st.before.sprites.some((sp) => sp.tag === x.tag))
    sc.out.push({
      line: st.n,
      severity: "warning",
      message: `${sc.chars.get(x.tag)?.name ?? x.tag} isn't on screen here.`,
    });
}

function checkMusic(sc: SceneCheck, st: StmtAt, x: StmtOf<"play">) {
  if (sc.m?.media && x.channel === "music" && !sc.m.music.includes(x.name))
    sc.out.push({
      line: st.n,
      ...st.at(x.name),
      severity: "warning",
      message: `The game has no music called "${x.name}".`,
    });
}

function checkPov(sc: SceneCheck, st: StmtAt, x: StmtOf<"pov">) {
  if (sc.m && !sc.chars.get(x.who)?.pov)
    sc.out.push({
      line: st.n,
      severity: "error",
      message: `${x.who} has no narrator variant (${x.who}_n), so the scene can't be told from their view.`,
    });
}

/** A reaction: inside a chat, by someone in it, on a message that came before. */
function checkReact(sc: SceneCheck, st: StmtAt, x: StmtOf<"react">) {
  const { m } = sc,
    { chat } = st;
  if (!chat) {
    sc.out.push({
      line: st.n,
      severity: "error",
      message: "A reaction only works inside a chat block.",
    });
    return;
  }
  const who = x.by ? (sc.chars.get(x.by)?.name ?? x.by) : null;
  const members = membersOf(m, chat.target);
  if (x.by && members && !members.includes(x.by))
    sc.out.push({
      line: st.n,
      severity: "error",
      message: `${who} isn't in ${chatTitle(m, chat.target)}.`,
    });
  if (sc.cx.history !== null && !resolveRef(x.ref, priorAt(sc.phone, chatKey(chat.target), st.n))) {
    sc.out.push({
      line: st.n,
      severity: "error",
      message: `The reaction finds no message: nothing in ${chatTitle(m, chat.target)} before this ${x.byText ? `says „${x.ref}“` : `is called ${x.ref}`}.`,
    });
  }
}

/** A jump or call: not out of a chat, and to a label some scene (or the game) has. */
function checkJump(sc: SceneCheck, st: StmtAt, x: StmtOf<"jump" | "call">) {
  if (st.chat)
    sc.out.push({
      line: st.n,
      severity: "error",
      message: "A chat block can't jump away: end the chat first (un-indent the jump).",
    });
  if (!x.target) {
    sc.out.push({ line: st.n, severity: "error", message: "Pick the scene this continues at." });
    return;
  }
  const { labels } = sc.cx;
  if (labels && !sc.ownLabels.has(x.target) && !labels.has(x.target)) {
    sc.out.push({
      line: st.n,
      ...st.at(x.target),
      severity: "error",
      message: `No scene has the label "${x.target}".`,
    });
  }
}

/** A chat's head: a group the game declares, or two people. */
function checkChatHead(
  out: Problem[],
  line: number,
  h: ChatHead,
  m: Manifest | null,
  chars: Map<string, unknown>,
) {
  if (!m) return;
  if ("dm" in h.target) {
    for (const id of h.target.dm)
      if (!chars.has(id))
        out.push({ line, severity: "error", message: `The game has no character called "${id}".` });
    return;
  }
  if (!m.chats?.length || groupOf(m, h.target.group)) return; // no groups read (chats.rpy missing): nothing to check against
  out.push({
    line,
    severity: "error",
    message: chars.has(h.target.group)
      ? `${h.target.group} is a person, not a group: a chat with them is written as two people (${h.target.group} & …).`
      : `The phone has no group chat "${h.target.group}" (groups are declared in features/phone/content/chats/chats.rpy).`,
  });
}

/** A message in a chat: from someone in it, with arguments the game takes, and a reply that finds its message. */
function checkMessage(
  out: Problem[],
  line: number,
  tail: string,
  who: string,
  h: ChatHead,
  name: string,
  m: Manifest | null,
  chars: Map<string, { name: string }>,
  phone: PhoneIndex,
  historyKnown: boolean,
) {
  const members = membersOf(m, h.target);
  if (members && !members.includes(who))
    out.push({
      line,
      severity: "error",
      message: `${chars.get(who)?.name ?? who} isn't in ${name}. End the chat block for spoken lines.`,
    });
  const a = parseArgs(tail);
  checkMessageArgs(out, line, a, h);
  if (
    a.reply !== null &&
    historyKnown &&
    !resolveRef(a.reply, priorAt(phone, chatKey(h.target), line))
  ) {
    out.push({
      line,
      severity: "error",
      message: `The reply finds no message: nothing in ${name} before this says „${a.reply}“ or is called that.`,
    });
  }
  if (a.photos) checkPhotos(out, line, a.photos, m);
}

/** What each argument a message can have takes. */
const MESSAGE_TAKES: Record<string, string> = {
  reply: "a text in quotes",
  id: "a name in quotes",
  typing: "seconds (typing=1.5)",
};

/** A message's arguments: only ones the game takes, written so the editor can read them, nothing after them. */
function checkMessageArgs(out: Problem[], line: number, a: MsgArgs, h: ChatHead) {
  if (a.typing && h.log)
    out.push({
      line,
      severity: "warning",
      message: "Typing only shows in a live chat. A chat that arrived earlier ignores it.",
    });
  for (const o of a.other) {
    const k = /^(\w+)/.exec(o)?.[1];
    if (k && MESSAGE_TAKES[k])
      out.push({
        line,
        severity: "warning",
        message: `The editor can't read ${o}: ${k} takes ${MESSAGE_TAKES[k]}.`,
      });
    else
      out.push({
        line,
        severity: "error",
        message: `A message doesn't take ${k ?? o}: only reply, id, photos and typing.`,
      });
  }
  // a comment after the line is fine
  const rest = a.rest.replace(/^#.*$|\s+#.*$/, "");
  if (rest)
    out.push({ line, severity: "error", message: `A message can't have "${rest}" after it.` });
}

/** Photos the game doesn't have yet (only once it has any: before that, all of them would be missing). */
function checkPhotos(out: Problem[], line: number, photos: string[], m: Manifest | null) {
  if (!m?.photos || !Object.keys(m.photos).length) return;
  for (const ph of photos)
    if (!m.photos[ph] && !m.imageFiles[ph])
      out.push({ line, severity: "info", message: `The phone has no photo "${ph}" yet.` });
}

/** Unknown text tags, and paired ones left open. */
function checkTags(out: Problem[], line: number, offset: number, raw: string) {
  const open: OpenTag[] = [];
  for (const t of tokenize(raw)) {
    if (t.kind !== "tag" || t.name.startsWith("#")) continue; // {#comment}
    const pos = { from: offset + t.from, to: offset + t.to };
    if (!KNOWN_TAGS.has(t.name))
      out.push({
        line,
        ...pos,
        severity: "warning",
        message: `Ren'Py doesn't know the text tag {${t.name}}.`,
      });
    else if (PAIRED.has(t.name)) pairTag(out, line, open, { name: t.name, ...pos }, t.close);
  }
  for (const o of open)
    out.push({
      line,
      from: o.from,
      to: o.to,
      severity: "warning",
      message: `{${o.name}} is never closed with {/${o.name}}.`,
    });
}

type OpenTag = { name: string; from: number; to: number };

/** An opening tag waits in `open`; a closing one takes the last open tag of its name away. */
function pairTag(out: Problem[], line: number, open: OpenTag[], tag: OpenTag, close: boolean) {
  if (!close) {
    open.push(tag);
    return;
  }
  const k = open.map((o) => o.name).lastIndexOf(tag.name);
  if (k >= 0) open.splice(k, 1);
  else
    out.push({
      line,
      from: tag.from,
      to: tag.to,
      severity: "warning",
      message: `{/${tag.name}} closes something that was never opened.`,
    });
}
