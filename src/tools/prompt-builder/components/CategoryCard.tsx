import { Tabs } from "@base-ui/react/tabs";
import { ArrowDown, ArrowUp, Copy, PencilLine, Plus, Trash2 } from "lucide-react";
import { useRef, useState } from "react";
import { MotionFollow, MotionItem, MotionList, liftItem } from "@game-tools/ui/motion-list";
import type { Category, ListKey } from "../lib/types";
import { segColor, sameKey } from "../lib/prompt";
import type { TagDb } from "../lib/tags";
import { uniqueId } from "@/shared/lib/utils";
import { Confirm } from "@game-tools/ui/confirm";
import { IconButton } from "@game-tools/ui/icon-button";
import { HoverActions, Section } from "@game-tools/ui/section";
import { EASE } from "@game-tools/ui/flair";
import { AnimatePresence, fade, LayoutGroup, m, spring } from "@game-tools/ui/motion";
import { useMorph } from "@game-tools/ui/use-morph";
import { TagList } from "./TagList";
import { useDropTarget } from "../lib/dnd";

const NONE = "__none";

type Props = {
  cat: Category;
  color: number;
  db: TagDb | null;
  activeKey: ListKey;
  setActive: (k: ListKey) => void;
  onChange: (fn: (c: Category) => void) => void;
  onDelete: () => void;
  /** Move this category one slot earlier (-1) or later (1) — also its place in the prompt. */
  onMove: (dir: -1 | 1) => void;
  canUp: boolean;
  canDown: boolean;
};

/** A pick-one group (Outfit, Expression, Pose, …). The selected tab is what goes into the prompt.
    Double-click a tab to rename it; category and preset actions show on hover. */
export function CategoryCard({
  cat,
  color,
  db,
  activeKey,
  setActive,
  onChange,
  onDelete,
  onMove,
  canUp,
  canDown,
}: Props) {
  const nameRef = useRef<HTMLInputElement>(null);
  const [renaming, setRenaming] = useState<string | null>(null);
  const sel = cat.presets.find((p) => p.id === cat.selected) ?? null;
  const hex = segColor(color);

  const editPreset = (id: string, fn: (p: Preset) => void) =>
    onChange((c) => {
      const p = c.presets.find((p) => p.id === id);
      if (p) fn(p);
    });

  const addPreset = (from?: { name: string; tags: string[] }) => {
    const name = from ? `${from.name} copy` : `${cat.name} ${cat.presets.length + 1}`;
    const id = uniqueId(
      name,
      cat.presets.map((p) => p.id),
    );
    onChange((c) => {
      c.presets.push({ id, name, tags: from ? [...from.tags] : [] });
      c.selected = id;
    });
    setActive({ kind: "preset", cat: cat.id, preset: id });
    setRenaming(id);
  };

  const move = (dir: -1 | 1) => {
    if (dir === -1 ? !canUp : !canDown) return;
    liftItem(nameRef.current);
    onMove(dir);
  };

  return (
    <Section
      color={hex}
      title={<CategoryName nameRef={nameRef} name={cat.name} onChange={onChange} move={move} />}
      actions={
        <CategoryActions
          cat={cat}
          canUp={canUp}
          canDown={canDown}
          move={move}
          onDelete={onDelete}
        />
      }
    >
      <Tabs.Root
        value={cat.selected ?? NONE}
        onValueChange={(v: string) => {
          onChange((c) => {
            c.selected = v === NONE ? null : v;
          });
          if (v !== NONE) setActive({ kind: "preset", cat: cat.id, preset: v });
        }}
      >
        <div className="mt-3 flex items-start gap-2">
          {/* One LayoutGroup per card, so each card's underline slides only between its own tabs. */}
          <LayoutGroup id={`cat-${cat.id}`}>
            <Tabs.List
              activateOnFocus
              className="relative flex min-w-0 flex-1 flex-wrap items-center gap-x-0.5 gap-y-1"
            >
              <Tabs.Tab
                value={NONE}
                title="Leave this category out of the prompt"
                className={tabCls}
              >
                None
                {!sel && <Underline color={hex} />}
              </Tabs.Tab>
              <MotionList>
                {cat.presets.map((p) => (
                  <MotionItem as="span" key={p.id} className="inline-flex">
                    <PresetTab
                      p={p}
                      cat={cat.id}
                      hex={hex}
                      selected={sel?.id === p.id}
                      renaming={renaming === p.id}
                      setRenaming={setRenaming}
                      editPreset={editPreset}
                    />
                  </MotionItem>
                ))}
              </MotionList>
              <MotionFollow className="inline-flex">
                <IconButton
                  icon={Plus}
                  size="sm"
                  label={`New ${cat.name.toLowerCase() || "preset"}`}
                  onClick={() => addPreset()}
                />
              </MotionFollow>
            </Tabs.List>
          </LayoutGroup>

          {sel && (
            <PresetActions
              sel={sel}
              onRename={() => setRenaming(sel.id)}
              onCopy={() => addPreset(sel)}
              onChange={onChange}
            />
          )}
        </div>

        <PresetTags
          sel={sel}
          cat={cat}
          db={db}
          hex={hex}
          active={!!sel && sameKey(activeKey, { kind: "preset", cat: cat.id, preset: sel.id })}
          setActive={setActive}
          editPreset={editPreset}
        />
      </Tabs.Root>
    </Section>
  );
}

type Preset = Category["presets"][number];
type Edit = (fn: (c: Category) => void) => void;

/** The category's name, edited in place; Alt+↑/↓ move the category. */
function CategoryName({
  nameRef,
  name,
  onChange,
  move,
}: {
  nameRef: React.RefObject<HTMLInputElement | null>;
  name: string;
  onChange: Edit;
  move: (dir: -1 | 1) => void;
}) {
  return (
    <input
      ref={nameRef}
      value={name}
      onKeyDown={(e) => {
        if (!e.altKey || (e.key !== "ArrowUp" && e.key !== "ArrowDown")) return;
        e.preventDefault();
        move(e.key === "ArrowUp" ? -1 : 1);
        // React may re-insert this node while reordering, which drops focus.
        requestAnimationFrame(() => {
          nameRef.current?.focus();
          nameRef.current?.scrollIntoView({ block: "nearest" });
        });
      }}
      onChange={(e) =>
        onChange((c) => {
          c.name = e.target.value;
        })
      }
      aria-label="Category name"
      className="field-sizing-content min-w-12 max-w-full bg-transparent focus:outline-hidden"
    />
  );
}

function CategoryActions({
  cat,
  canUp,
  canDown,
  move,
  onDelete,
}: {
  cat: Category;
  canUp: boolean;
  canDown: boolean;
  move: (dir: -1 | 1) => void;
  onDelete: () => void;
}) {
  return (
    <>
      <IconButton
        icon={ArrowUp}
        label="Move up"
        kbd="Alt+↑"
        disabled={!canUp}
        onClick={() => move(-1)}
      />
      <IconButton
        icon={ArrowDown}
        label="Move down"
        kbd="Alt+↓"
        disabled={!canDown}
        onClick={() => move(1)}
      />
      <Confirm
        message={`Delete the whole "${cat.name}" category with ${cat.presets.length} presets?`}
        label="Delete category"
        onConfirm={onDelete}
      >
        <IconButton icon={Trash2} tone="danger" label={`Delete category “${cat.name}”`} />
      </Confirm>
    </>
  );
}

/** A preset's tab, or its name being edited (double-click). */
function PresetTab({
  p,
  cat,
  hex,
  selected,
  renaming,
  setRenaming,
  editPreset,
}: {
  p: Preset;
  cat: string;
  hex: string;
  selected: boolean;
  renaming: boolean;
  setRenaming: (id: string | null) => void;
  editPreset: (id: string, fn: (p: Preset) => void) => void;
}) {
  const dropTarget = useDropTarget();
  if (renaming)
    return (
      <span className="relative inline-flex h-8 items-center px-2">
        <input
          autoFocus
          onFocus={(e) => e.currentTarget.select()}
          value={p.name}
          aria-label="Preset name"
          onChange={(e) =>
            editPreset(p.id, (x) => {
              x.name = e.target.value;
            })
          }
          onKeyDown={(e) => {
            if (e.key === "Enter" || e.key === "Escape") e.currentTarget.blur();
          }}
          onBlur={() => setRenaming(null)}
          className="field-sizing-content min-w-8 rounded-md bg-ink-3 px-1 font-sans text-base text-paper outline-2 outline-(--c) focus:outline-solid"
          style={{ "--c": hex } as React.CSSProperties}
        />
        {selected && <Underline color={hex} />}
      </span>
    );
  return (
    <Tabs.Tab
      value={p.id}
      className={tabCls}
      onDoubleClick={() => setRenaming(p.id)}
      title="Double-click to rename"
      {...dropTarget({ kind: "preset", cat, preset: p.id })}
    >
      {p.name || "untitled"}
      <small className="ml-1.5 font-talk text-xs tabular-nums text-taupe">{p.tags.length}</small>
      {selected && <Underline color={hex} />}
    </Tabs.Tab>
  );
}

/** Rename, duplicate and delete the picked preset (on hover). */
function PresetActions({
  sel,
  onRename,
  onCopy,
  onChange,
}: {
  sel: Preset;
  onRename: () => void;
  onCopy: () => void;
  onChange: Edit;
}) {
  return (
    <HoverActions>
      <IconButton icon={PencilLine} size="sm" label={`Rename “${sel.name}”`} onClick={onRename} />
      <IconButton icon={Copy} size="sm" label={`Duplicate “${sel.name}”`} onClick={onCopy} />
      <Confirm
        message={`Delete preset "${sel.name}"?`}
        onConfirm={() =>
          onChange((c) => {
            const i = c.presets.findIndex((p) => p.id === sel.id);
            c.presets.splice(i, 1);
            c.selected = c.presets[Math.min(i, c.presets.length - 1)]?.id ?? null;
          })
        }
      >
        <IconButton icon={Trash2} size="sm" tone="danger" label={`Delete “${sel.name}”`} />
      </Confirm>
    </HoverActions>
  );
}

/** The picked preset's tags. Another preset: its tags fade in while the box morphs to their height (no gap, nothing
 *  below jumps). */
function PresetTags({
  sel,
  cat,
  db,
  hex,
  active,
  setActive,
  editPreset,
}: {
  sel: Preset | null;
  cat: Category;
  db: TagDb | null;
  hex: string;
  active: boolean;
  setActive: (k: ListKey) => void;
  editPreset: (id: string, fn: (p: Preset) => void) => void;
}) {
  const tagBox = useRef<HTMLDivElement>(null);
  useMorph(tagBox, sel?.id ?? NONE, EASE);
  return (
    <div ref={tagBox} className="relative mt-2">
      <AnimatePresence initial={false} mode="popLayout">
        <m.div
          key={sel?.id ?? NONE}
          initial={{ opacity: 0, y: 4 }}
          animate={{ opacity: 1, y: 0, transition: { ...spring.smooth, opacity: fade.in } }}
        >
          {!sel ? (
            <p className="flex min-h-11 items-center rounded-lg border-2 border-dashed border-ink-3 px-3 font-talk text-base text-taupe">
              Left out of the prompt.{" "}
              {cat.presets.length ? "Pick a preset above to use it." : "Add a preset with +."}
            </p>
          ) : (
            <TagList
              listKey={{ kind: "preset", cat: cat.id, preset: sel.id }}
              tags={sel.tags}
              db={db}
              accent={hex}
              active={active}
              onActivate={() => setActive({ kind: "preset", cat: cat.id, preset: sel.id })}
              onChange={(tags) =>
                editPreset(sel.id, (p) => {
                  p.tags = tags;
                })
              }
            />
          )}
        </m.div>
      </AnimatePresence>
    </div>
  );
}

const tabCls =
  "relative inline-flex h-8 items-center rounded-md px-2 font-sans text-base text-taupe transition-colors hover:bg-ink-2 hover:text-paper data-active:text-paper";

/** The selected tab's underline. Shares one layoutId within the card's LayoutGroup, so it springs to the new tab. */
function Underline({ color }: { color: string }) {
  return (
    <m.span
      layoutId="tab-underline"
      aria-hidden
      transition={spring.bouncy}
      className="pointer-events-none absolute inset-x-2 bottom-0.5 h-[3px] rounded-full"
      style={{ background: color }}
    />
  );
}
