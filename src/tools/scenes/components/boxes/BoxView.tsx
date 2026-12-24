import { EditorView } from "@codemirror/view";
import { useEffect, useEffectEvent, useLayoutEffect, useMemo, useRef, useState } from "react";
import { useShallow } from "zustand/shallow";
import { useGame } from "@/shared/lib/game";
import { EmptyState } from "@/shared/ui/tool-page";
import { cascade, spotlight, unfold } from "@game-tools/ui/flair";
import { useScrollOff } from "@/shared/ui/scrollOff";
import { allBoxes, buildTree, type Box, type Tree } from "../../lib/blocks";
import { sceneCast } from "../../lib/cast";
import type { Problem } from "../../lib/checks";
import { lineIds } from "../../lib/editorState";
import { readInfo } from "../../lib/header";
import { labelOf, labelsIn } from "../../lib/labels";
import { setCaret } from "../../lib/richtext";
import { playScript } from "../../lib/stage";
import { idAt, useSceneUi } from "../../lib/ui";
import { boxFor, type Swap } from "../../lib/viewSwap";
import { useChapters, useScenes } from "../../state";
import { phoneIndex, type ChatMsg } from "../../lib/phone";
import { baseName } from "@/shared/vault/store";
import { FixButton } from "../problems";
import { BoxMenus } from "./BoxMenus";
import { BoxContext, type BoxCtx } from "./context";
import { BoxItem, List } from "./List";
import { CARD_MIN, CARD_OUT, TitleCard } from "@/shared/ui/title-card";
import { tokenize } from "../../lib/renpyText";
import "@/shared/ui/boxes.css";
import "./boxes.css";

/** The script as boxes: what people say, narration, notes, stage changes, choices and chats, with a slot between
 *  every two of them where new things are added. There's nowhere else to type, so the Ren'Py stays valid. The file
 *  lives in the (hidden) CodeMirror `view`; every box edits its own lines there. */
export function BoxView({
  view,
  swap,
  history,
}: {
  view: EditorView;
  swap: Swap | null;
  history: ChatMsg[] | null;
}) {
  const { script, problems, focus, reveal, tabs, rawIds, opened, loaded } = useBoxUi();
  const manifest = useGame((s) => s.manifest);
  const head = useSceneHeader();
  const page = usePage();
  const tree = useTree(script, rawIds, view);
  const ctx = useBoxCtx(view, script, manifest, problems, tree, history);
  const { building, card, pointed } = useOpening(page, tree, swap, loaded, opened);
  usePointing(page, { focus, script, reveal, tree, tabs, building, view }, pointed);

  if (!script || !tree || !ctx) return null;
  return (
    <BoxContext.Provider value={ctx}>
      <div className="relative h-full">
        <div ref={page} className="bx-page h-full overflow-y-auto">
          <div className="bx-col">
            {building ? null : <SceneBoxes tree={tree} view={view} problems={problems} />}
          </div>
        </div>
        {card && (
          <TitleCard
            out={card.out}
            title={head.title || head.fileName}
            top={head.chapterName}
            line={quoted(tree.scene ? firstLine(tree.scene.boxes) : "")}
          />
        )}
      </div>
      <BoxMenus />
    </BoxContext.Provider>
  );
}

/** The scrolling page (keeps the scroll from going past its ends). */
function usePage() {
  const page = useRef<HTMLDivElement>(null);
  useScrollOff(page);
  return page;
}

/** The script's boxes (the lines shown as Ren'Py stay so: their ids are kept across edits). */
function useTree(script: Ui["script"], rawIds: Ui["rawIds"], view: EditorView) {
  return useMemo(() => {
    if (!script) return null;
    const ids = view.state.field(lineIds);
    const raw = new Set<number>();
    if (rawIds.size)
      ids.forEach((id, i) => {
        if (rawIds.has(id)) raw.add(i + 1);
      });
    return buildTree(script, raw);
  }, [script, rawIds, view]);
}

/** Pointing at something on the page: a caret an edit asked for, a problem clicked in the checks list. */
function usePointing(
  page: PageRef,
  d: Pick<Ui, "focus" | "script" | "reveal" | "tabs"> & {
    tree: Tree | null;
    building: boolean;
    view: EditorView;
  },
  pointed: React.RefObject<boolean>,
) {
  useFocusRequest(page, d.focus, d.script, d.building, pointed);
  useReveal(page, d, pointed);
}

/** What the box view follows in the scenes UI. */
function useBoxUi() {
  const script = useSceneUi((s) => s.script);
  const problems = useSceneUi((s) => s.problems);
  const focus = useSceneUi((s) => s.focus);
  const reveal = useSceneUi((s) => s.reveal);
  const tabs = useSceneUi((s) => s.tabs);
  const rawIds = useSceneUi((s) => s.rawIds);
  const opened = useSceneUi((s) => s.opened);
  const loaded = useSceneUi((s) => s.loaded);
  return { script, problems, focus, reveal, tabs, rawIds, opened, loaded };
}

type Ui = ReturnType<typeof useBoxUi>;
type PageRef = React.RefObject<HTMLDivElement | null>;

/** For the title card: the scene's title and chapter (only the header's: not on every keystroke), its file's name. */
function useSceneHeader() {
  const { title, chapter } = useScenes(
    useShallow((s) => {
      const i = readInfo(s.text);
      return { title: i.title, chapter: i.chapter };
    }),
  );
  const fileName = useScenes((s) => (s.path ? baseName(s.path) : ""));
  const chapterName = useChapters((c) =>
    chapter ? (c.list?.find((x) => x.id === chapter)?.name ?? chapter) : "",
  );
  return { title, fileName, chapterName };
}

/** What every box reads (one object, kept: its `epoch` goes up when the cast or the game's characters change). */
function useBoxCtx(
  view: EditorView,
  script: Ui["script"],
  manifest: BoxCtx["manifest"],
  problems: Problem[],
  tree: Tree | null,
  history: ChatMsg[] | null,
) {
  const shared = useRef<BoxCtx | null>(null);
  const epochKey = useRef("");
  const found = useRef<{ problems: Problem[]; ids: number[] }>({ problems: [], ids: [] });
  return useMemo<BoxCtx | null>(() => {
    if (!script) return null;
    const ids = view.state.field(lineIds);
    // found at the last check: they stay with their lines (by name) when lines move before the next one
    if (found.current.problems !== problems)
      found.current = { problems, ids: problems.map((p) => ids[p.line - 1]) };
    const lineOf = new Map(ids.map((id, i) => [id, i + 1]));
    const byLine = new Map<number, Problem[]>();
    problems.forEach((p, i) => {
      const line = lineOf.get(found.current.ids[i]);
      if (line) byLine.set(line, [...(byLine.get(line) ?? []), p]);
    });
    const label = labelOf(script) ?? "scene";
    const cast = sceneCast(view.state);
    const prev = shared.current;
    const key = cast.join() + (manifest ? `+m${manifest.characters.length}` : "");
    const epoch =
      (prev?.epoch ?? 0) + (key !== epochKey.current || prev?.manifest !== manifest ? 1 : 0);
    epochKey.current = key;
    const next: BoxCtx = {
      view,
      manifest,
      stages: playScript(script),
      cast,
      problems: byLine,
      base: label.replace(/^(sc|scene)_/, ""),
      labels: labelsIn(script),
      epoch,
      ids: view.state.field(lineIds),
      structure: tree ? structureOf(tree, view.state.field(lineIds)) : "",
      phone: phoneIndex(script, history),
    };
    shared.current = prev ? Object.assign(prev, next) : next;
    return shared.current;
  }, [view, script, manifest, problems, tree, history]);
}

/* A scene opens: first only its title card is drawn (and shown), then all its boxes in one go, which keeps the page
   busy for a moment while the card goes on playing (see @/shared/ui/title-card.tsx). Once the card has been up long enough it
   goes, the page starts at its bottom (where you go on writing) and what's on screen falls into place. */
// Coming from the source view (`swap`, same editor) the scene isn't opening: no card, the boxes are there at once,
// the line you were on is put where it was on screen and they unfold from it.
function useOpening(
  page: PageRef,
  tree: Tree | null,
  swap: Swap | null,
  loaded: Ui["loaded"],
  opened: Ui["opened"],
) {
  // kept from mount: the tree may only come later, when the prop has already been cleared
  const swapped = useRef(swap && swap.loaded === loaded ? swap : null);
  const [built, setBuilt] = useState<unknown>(() => (swapped.current ? opened : undefined));
  // a caret or problem was pointed at since the boxes were built: the opening then doesn't take the page to the bottom
  const pointed = useRef(false);
  const [card, setCard] = useState<Card | null>(null);
  const building = !!tree && built !== opened;
  const cardAt = useRef(0);
  useLayoutEffect(() => {
    if (!building) return;
    cardAt.current = performance.now();
    setCard({ for: opened, out: false });
    // two frames: the card is on screen (and playing) before the boxes are built
    let f = requestAnimationFrame(() => {
      f = requestAnimationFrame(() => setBuilt(opened));
    });
    return () => cancelAnimationFrame(f);
  }, [building, opened]);
  const handed = useRef<unknown>(undefined);
  const hasTree = useEffectEvent(() => tree !== null);
  useLayoutEffect(() => {
    const el = page.current;
    if (building || !el || !hasTree() || handed.current === built) return;
    handed.current = built;
    pointed.current = false;
    const swap = swapped.current;
    if (swap) {
      swapped.current = null;
      unfoldFrom(el, swap);
      return;
    }
    return playOpening(el, { built, cardAt: cardAt.current, pointed, setCard });
  }, [building, built, page]);
  return { building, card, pointed };
}

type Card = { for: unknown; out: boolean };

/** From the source view: the line you were on is put where it was on screen, and the boxes unfold from it. */
function unfoldFrom(el: HTMLElement, swap: Swap) {
  const box = boxFor(el, swap.line);
  if (box) el.scrollTop += box.getBoundingClientRect().top - swap.y;
  unfold(el.querySelectorAll(OPENING), swap.y);
}

/** Once the card has been up long enough: it goes, the page is at its bottom (unless something was pointed at
 *  meanwhile) and the boxes fall into place. Only another scene opening (or the view going) calls it off: the script is
 *  parsed again meanwhile (a reload does, more than once), which mustn't. */
function playOpening(
  el: HTMLElement,
  o: {
    built: unknown;
    cardAt: number;
    pointed: React.RefObject<boolean>;
    setCard: React.Dispatch<React.SetStateAction<Card | null>>;
  },
) {
  const { built, pointed, setCard } = o;
  el.dataset.opening = "1";
  el.scrollTop = el.scrollHeight;
  let gone = 0;
  const go = window.setTimeout(
    () => {
      delete el.dataset.opening;
      if (!pointed.current) el.scrollTop = el.scrollHeight;
      setCard((c) => c && { ...c, out: true });
      cascade([...el.querySelectorAll<HTMLElement>(OPENING)].reverse());
      gone = window.setTimeout(() => setCard((c) => (c?.for === built ? null : c)), CARD_OUT);
    },
    Math.max(0, CARD_MIN - (performance.now() - o.cardAt)),
  );
  return () => {
    window.clearTimeout(go);
    window.clearTimeout(gone);
    delete el.dataset.opening;
  };
}

/** After an edit that moved lines: the caret goes where the edit said. */
function useFocusRequest(
  page: PageRef,
  focus: Ui["focus"],
  script: Ui["script"],
  building: boolean,
  pointed: React.RefObject<boolean>,
) {
  useLayoutEffect(() => {
    // while the title card is up there are no boxes yet: the request waits for them
    if (!focus || !page.current || building) return;
    pointed.current = true;
    const box = page.current.querySelector(`[data-line="${focus.line}"]`);
    const el = box?.querySelector<HTMLElement>("[data-text]");
    if (el) {
      caretInto(el, focus.caret);
      el.scrollIntoView({ block: "nearest" });
    } else if (box) {
      box.querySelector<HTMLElement>("[data-card]")?.focus({ preventScroll: true });
      box.scrollIntoView({ block: "nearest" });
    }
    useSceneUi.setState({ focus: null });
  }, [focus, script, building, page, pointed]);
}

type Caret = NonNullable<Ui["focus"]>["caret"];

/** The caret into a box's text: a textarea, a Ren'Py box's editor, or rich text. */
function caretInto(el: HTMLElement, caret: Caret) {
  if (el instanceof HTMLTextAreaElement) {
    el.focus({ preventScroll: true });
    el.setSelectionRange(el.value.length, el.value.length);
  } else if (el.classList.contains("cm-content")) {
    const cm = EditorView.findFromDOM(el);
    if (!cm) return;
    cm.focus();
    const end = cm.state.doc.length;
    cm.dispatch({ selection: { anchor: caretOffset(caret, end) } });
  } else setCaret(el, caret);
}

function caretOffset(caret: Caret, end: number) {
  if (typeof caret === "number") return Math.min(caret, end);
  return caret === "start" ? 0 : end;
}

/** A problem clicked in the checks list: open the tab it's in, scroll there, point at it. */
function useReveal(
  page: PageRef,
  d: Pick<Ui, "reveal" | "tabs"> & { tree: Tree | null; building: boolean; view: EditorView },
  pointed: React.RefObject<boolean>,
) {
  const { reveal, tree, tabs, building, view } = d;
  useEffect(() => {
    if (!reveal || !tree || !page.current || building) return;
    const path = tabsTo(tree, reveal.line).map(([menu, i]) => [idAt(view, menu), i] as const);
    const need = path.filter(([menu, i]) => (tabs[menu] ?? 0) !== i);
    if (need.length) {
      useSceneUi.setState((s) => ({ tabs: { ...s.tabs, ...Object.fromEntries(need) } }));
      return;
    }
    const hit = smallestAt(page.current, reveal.line);
    if (hit) {
      pointed.current = true;
      const target = hit.classList.contains("bx-box")
        ? hit
        : (hit.querySelector<HTMLElement>(".bx-box") ?? hit);
      target.scrollIntoView({ block: "center", behavior: "smooth" });
      spotlight(target, page.current, ".bx-box");
      hit.querySelector<HTMLElement>("[data-text]")?.focus({ preventScroll: true });
    }
    useSceneUi.setState({ reveal: null });
  }, [reveal, tree, tabs, building, view, page, pointed]);
}

/** The smallest box on the page that holds line `n`. */
function smallestAt(page: HTMLElement, n: number) {
  return [...page.querySelectorAll<HTMLElement>("[data-from]")]
    .filter((el) => +el.dataset.from! <= n && n <= +el.dataset.to!)
    .sort((a, b) => +a.dataset.to! - +a.dataset.from! - (+b.dataset.to! - +b.dataset.from!))[0];
}

/** The scene's boxes: what's before its label, the scene, and its other labels; with no label, the fix for it. */
function SceneBoxes({
  tree,
  view,
  problems,
}: {
  tree: Tree;
  view: EditorView;
  problems: Problem[];
}) {
  if (!tree.scene) {
    const p = problems.find((p) => p.fix?.kind === "after" || p.fix?.kind === "start");
    return (
      <EmptyState
        className="flex-none py-24"
        title="The script has no label yet, so nothing can jump to it."
      >
        {p && <FixButton view={view} problem={p} variant="primary" className="mt-4" />}
      </EmptyState>
    );
  }
  return (
    <>
      {tree.pre.length > 0 && (
        <div className="mb-4 space-y-1.5 opacity-80">
          {tree.pre.map((b) => (
            <BoxItem
              key={b.from}
              box={b}
              prev={null}
              next={null}
              layout={{ indent: 0, tight: true, level: false, chat: false }}
            />
          ))}
        </div>
      )}
      <List
        boxes={tree.scene.boxes}
        start={tree.scene.place}
        layout={{ ...tree.scene.place, tight: false }}
      />
      {tree.extra.map((sec) => (
        <section key={sec.line}>
          <p className="bx-section">
            Label <code>{sec.name}</code>
            {!sec.reached && (
              <span className="font-talk text-xs">(nothing in this scene jumps here)</span>
            )}
          </p>
          <List boxes={sec.boxes} start={sec.place} layout={{ ...sec.place, tight: false }} />
        </section>
      ))}
    </>
  );
}

/** What falls into place when the scene opens: everything at the top of the page and in its lists. */
const OPENING =
  ".bx-col > :not(.bx-list), .bx-col > .bx-list > *, .bx-col > section > :not(.bx-list), .bx-col > section > .bx-list > *";

/** Every box of the scene, nested ones included, by its first line's name. */
function structureOf(tree: Tree, ids: number[]) {
  const lists = [
    tree.pre,
    ...(tree.scene ? [tree.scene.boxes] : []),
    ...tree.extra.map((s) => s.boxes),
  ];
  return lists.map((l) => [...allBoxes(l)].map((b) => ids[b.from - 1]).join()).join("|");
}

/** The choice tabs to open to show line `n`: [choice line, option] pairs, outermost first. */
function tabsTo(tree: Tree, n: number): [number, number][] {
  const walk = (list: Box[]): [number, number][] | null => {
    for (const b of list) {
      if (b.kind === "menu") {
        for (let i = 0; i < b.options.length; i++) {
          const o = b.options[i];
          const inside =
            [...allBoxes(o.boxes)].some((x) => x.from <= n && n <= x.to) || o.line === n;
          if (inside) return [[b.from, i], ...(walk(o.boxes) ?? [])];
        }
      }
    }
    return null;
  };
  return (
    (tree.scene && walk(tree.scene.boxes)) ??
    tree.extra.map((s) => walk(s.boxes)).find(Boolean) ??
    []
  );
}

/** The scene's first line that's said, as plain text (no tags), for the title card. */
function firstLine(boxes: Box[]): string {
  const say = boxes.find((b) => b.kind === "say" && b.raw.trim());
  if (!say || say.kind !== "say") return "";
  return tokenize(say.raw)
    .map((t) => (t.kind === "tag" ? "" : t.text === "\n" ? " " : t.text))
    .join("")
    .trim();
}

const quoted = (s: string) => (s ? `“${s}”` : "");
