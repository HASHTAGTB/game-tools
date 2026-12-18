import { useEffect, useRef, useState, type ReactNode } from "react";
import { BookOpen, Pencil, SquarePlus } from "lucide-react";
import { uniqueId } from "@/shared/lib/utils";
import { AddField } from "@game-tools/ui/field";
import { MenuGroup, MenuItem, MenuRule } from "@game-tools/ui/menu";
import { Fold } from "@game-tools/ui/collapsible";
import { MotionFollow, MotionList } from "@game-tools/ui/motion-list";
import { IconButton } from "@game-tools/ui/icon-button";
import { visible } from "../lib/colors";
import {
  catKey,
  isFiltered,
  itemsOf,
  pickedIn,
  RESERVED_CAT_IDS,
  togglePick,
  type DimKey,
} from "../lib/dims";
import { castOf, threadsOf } from "../lib/model";
import { samePage, type Reading } from "../lib/reader";
import { NO_FOCUS } from "../lib/types";
import { newChapter } from "../lib/actions";
import { nav } from "../lib/nav";
import { useTimeline } from "../state";
import { usePick } from "@/shared/lib/usePick";
import { DEFAULT_COLOR } from "@/shared/lib/colors";

const PALETTE = [
  "#e86a92",
  "#7fae5a",
  "#e0b44a",
  "#6c8fd9",
  "#d9603b",
  "#4fb39b",
  "#c98bd6",
  "#c4956a",
];

/** The sidebar's lists, like the game's menu: a vertical rule with text links. Characters, threads and each
 *  category's items are focus toggles (while reading: read that one); the book reads it as a page, the pencil edits.
 *  Every section closes like a Notes folder; a closed one still shows the rows that matter (the open view, focused or
 *  read items, what the Inspector edits). */
export function Sidebar() {
  const { doc, loaded, filter, viewId, selection, reading, select, read, edit, setFilter } =
    usePick(
      useTimeline,
      "doc",
      "loaded",
      "filter",
      "viewId",
      "selection",
      "reading",
      "select",
      "read",
      "edit",
      "setFilter",
    );
  const views = useSection("views");
  const chapters = useSection("chapters");
  const cast = castOf(doc.roster, doc.chapters);
  const threads = threadsOf(doc.threads, doc.chapters);
  const isSel = (kind: string, id: string) => selection?.kind === kind && selection.id === id;

  return (
    <div className="space-y-7 px-6">
      <MenuGroup title="Views" {...views}>
        <MenuRule>
          <MenuItem
            label="Everything"
            active={!reading && !isFiltered(filter) && !viewId}
            shut={!views.open && !(!reading && !isFiltered(filter) && !viewId)}
            layoutId="view-marker"
            onClick={() => {
              read(null);
              setFilter(NO_FOCUS, null);
            }}
          />
          <MotionList reset={loaded}>
            {doc.views.map((v) => (
              <MenuItem
                key={v.id}
                label={v.name}
                active={!reading && viewId === v.id}
                shut={!views.open && !(!reading && viewId === v.id) && !isSel("view", v.id)}
                layoutId="view-marker"
                editing={isSel("view", v.id)}
                onClick={() => {
                  read(null);
                  setFilter(v, v.id);
                }}
                actions={
                  <EditButton
                    label="Edit view"
                    onClick={() => select({ kind: "view", id: v.id })}
                  />
                }
              />
            ))}
          </MotionList>
        </MenuRule>
      </MenuGroup>

      <DimSection
        title="Characters"
        hint="Click to focus"
        dim="chars"
        items={cast}
        pageOf={(id) => ({ kind: "char", id })}
        noun="character"
        addHint="New character"
        onAdd={(n) => {
          const id = uniqueId(
            n,
            cast.map((c) => c.id),
          );
          edit((d) => {
            d.roster.push({ id, name: n, color: DEFAULT_COLOR });
          });
          select({ kind: "char", id });
        }}
      />

      <DimSection
        title="Threads"
        dim="threads"
        items={threads}
        pageOf={(id) => ({ kind: "thread", id })}
        noun="thread"
        addHint="New thread (a storyline)"
        onAdd={(n) => {
          const id = uniqueId(
            n,
            threads.map((t) => t.id),
          );
          edit((d) => {
            d.threads.push({ id, name: n, color: PALETTE[d.threads.length % PALETTE.length] });
          });
          select({ kind: "thread", id });
        }}
      />

      {doc.categories.map((cat) => {
        const items = itemsOf(cat, doc.chapters);
        return (
          <DimSection
            key={cat.id}
            title={cat.name}
            dim={catKey(cat.id)}
            items={items}
            pageOf={(id) => ({ kind: "item", cat: cat.id, id })}
            noun={cat.name}
            addHint={`New in ${cat.name}`}
            actions={
              <EditButton
                label={`Edit ${cat.name}`}
                onClick={() => select({ kind: "category", id: cat.id })}
              />
            }
            onAdd={(n) => {
              const id = uniqueId(
                n,
                items.map((t) => t.id),
              );
              edit((d) => {
                d.categories
                  .find((c) => c.id === cat.id)
                  ?.items.push({ id, name: n, color: PALETTE[items.length % PALETTE.length] });
              });
              select({ kind: "item", cat: cat.id, id });
            }}
          />
        );
      })}

      <AddField
        // padding: a closed section above sits right on what follows
        className="ml-4 pt-1.5"
        placeholder="New category"
        onAdd={(n) => {
          const id = uniqueId(n, [...doc.categories.map((c) => c.id), ...RESERVED_CAT_IDS]);
          edit((d) => {
            d.categories.push({ id, name: n, items: [] });
          });
          select({ kind: "category", id });
        }}
      />

      <MenuGroup
        title="Chapters"
        {...chapters}
        actions={
          <IconButton
            icon={SquarePlus}
            size="sm"
            tooltipSide="right"
            label="New chapter"
            disabled={!loaded}
            onClick={newChapter}
          />
        }
      >
        <MenuRule>
          <MotionList reset={loaded}>
            {doc.chapters.map((c) => (
              <MenuItem
                key={c.id}
                size="base"
                label={c.name}
                sub={c.when}
                active={isSel("chapter", c.id)}
                shut={!chapters.open && !isSel("chapter", c.id)}
                layoutId="chapter-marker"
                onClick={() => {
                  const back = !!reading;
                  read(null);
                  select({ kind: "chapter", id: c.id });
                  // coming back from the reader, the board has to be drawn first
                  if (back) setTimeout(() => nav.toChapter(c.id), 60);
                  else nav.toChapter(c.id);
                }}
              />
            ))}
          </MotionList>
        </MenuRule>
      </MenuGroup>
    </div>
  );
}

/** One list of what events are tagged with (characters, threads, a category's items): each a focus toggle, with
 *  buttons to read it as a page and to edit it, and a field to add one. */
function DimSection({
  title,
  hint,
  dim,
  items,
  pageOf,
  noun,
  addHint,
  onAdd,
  actions,
}: {
  title: string;
  hint?: string;
  dim: DimKey;
  items: { id: string; name: string; color: string }[];
  /** The page an item is read as. */
  pageOf: (id: string) => Reading;
  /** For the edit button: "character", "thread", or the category's name. */
  noun: string;
  addHint: string;
  onAdd: (name: string) => void;
  actions?: ReactNode;
}) {
  const { loaded, filter, selection, reading, select, read, setFilter } = usePick(
    useTimeline,
    "loaded",
    "filter",
    "selection",
    "reading",
    "select",
    "read",
    "setFilter",
  );
  const section = useSection(dim);
  const [adding, setAdding] = useState(false);
  const picked = pickedIn(filter, dim);
  const editing = (page: Reading) =>
    selection?.kind === page.kind &&
    selection.id === page.id &&
    selection.cat === (page.kind === "item" ? page.cat : undefined);
  return (
    <MenuGroup
      title={title}
      hint={hint}
      actions={
        <>
          {actions}
          <IconButton
            icon={SquarePlus}
            size="sm"
            tooltipSide="right"
            label={addHint}
            disabled={!loaded}
            onClick={() => {
              if (!section.open) section.onToggle();
              setAdding(true);
            }}
          />
        </>
      }
      {...section}
    >
      <MenuRule>
        <MotionList reset={loaded}>
          {items.map((it) => {
            const page = pageOf(it.id);
            const on = samePage(reading, page);
            const active = reading ? on : picked.includes(it.id);
            return (
              <MenuItem
                key={it.id}
                label={it.name}
                color={visible(it.color)}
                showIdle
                toggle
                active={active}
                shut={!section.open && !active && !editing(page)}
                faded={!reading && picked.length > 0 && !picked.includes(it.id)}
                editing={editing(page)}
                // while reading, a name reads that one instead (the board's focus can't be seen meanwhile), on the
                // same tab
                onClick={() =>
                  reading
                    ? read(page)
                    : setFilter(togglePick(filter, dim, it.id), null)
                }
                actions={
                  <>
                    <ReadButton
                      label={`Read ${it.name} as a page`}
                      on={on}
                      onClick={() => read(on ? null : page)}
                    />
                    <EditButton label={`Edit ${noun}`} onClick={() => select(page)} />
                  </>
                }
              />
            );
          })}
        </MotionList>
      </MenuRule>
      <MotionFollow>
        <AddLine
          open={adding && section.open}
          placeholder={addHint}
          onAdd={(n) => {
            setAdding(false);
            onAdd(n);
          }}
          onClose={() => setAdding(false)}
        />
      </MotionFollow>
    </MenuGroup>
  );
}

/** The name field a + button opens under its list: it folds in focused, Enter adds, Escape or leaving it empty folds
 *  it away again. */
function AddLine({
  open,
  placeholder,
  onAdd,
  onClose,
}: {
  open: boolean;
  placeholder: string;
  onAdd: (name: string) => void;
  onClose: () => void;
}) {
  const input = useRef<HTMLInputElement>(null);
  useEffect(() => {
    if (open) input.current?.focus();
  }, [open]);
  return (
    <Fold open={open}>
      {/* padding on an inner box: a margin would stick out of the fold, padding on the fold stays when it's shut */}
      <div className="pt-1">
        <AddField
          className="ml-4"
          inputRef={input}
          placeholder={placeholder}
          onAdd={onAdd}
          onCancel={onClose}
        />
      </div>
    </Fold>
  );
}

/** A sidebar section's open state and its toggle, for MenuGroup. */
function useSection(key: string) {
  const open = useTimeline((s) => !s.shut.has(key));
  return { open, onToggle: () => useTimeline.getState().toggleShut(key) };
}

const EditButton = ({ label, onClick }: { label: string; onClick: () => void }) => (
  <IconButton icon={Pencil} size="sm" tooltipSide="right" label={label} onClick={onClick} />
);

const ReadButton = ({
  label,
  on,
  onClick,
}: {
  label: string;
  on: boolean;
  onClick: () => void;
}) => (
  <IconButton
    icon={BookOpen}
    size="sm"
    tooltipSide="right"
    label={on ? "Back to the board" : label}
    pressed={on}
    onClick={onClick}
  />
);
