import { useMemo, type ReactNode } from "react";
import { BookOpen, Pencil } from "lucide-react";
import { uniqueId } from "@/shared/lib/utils";
import { AddField } from "@game-tools/ui/field";
import type { Folds } from "@game-tools/ui/menu";
import { IconButton } from "@game-tools/ui/icon-button";
import type { Act, ItemActs } from "@/shared/ui/item-actions";
import { MenuList, MenuRow, MenuSection, useMenuList } from "@/shared/ui/menu-list";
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
import { deletionOf } from "../lib/deletion";
import { nav } from "../lib/nav";
import { useTimeline, type Selection } from "../state";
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

/** A delete that asks first (deletion.ts says what goes), for a row's trash; none where nothing can be deleted (a
 *  game character, or one only events name). */
function useRemove() {
  const { ask } = useMenuList();
  return (sel: NonNullable<Selection>, label = "Delete"): Act | undefined => {
    if (!deletionOf(sel)) return undefined;
    return {
      label,
      run: () => {
        const d = deletionOf(sel);
        if (d)
          ask({
            title: `${d.label}?`,
            message: d.message,
            label: d.confirm,
            run: d.run,
          });
      },
    };
  };
}

/** The sidebar's lists, like the game's menu (shared/ui/menu-list.tsx): a vertical rule with text links. Characters,
 *  threads and each category's items are focus toggles (while reading: read that one). A row's actions
 *  (item-actions.tsx) are on it while hovered (they have no menu-only actions, so right-click opens none): the book
 *  reads it as a page, the pencil edits it in the Inspector, the trash deletes it (asking first, deletion.ts). Every
 *  section closes like a Notes folder (kept in the view state: `shut`); a closed one still shows the rows that matter
 *  (the open view, focused or read items, what the Inspector edits). */
export function Sidebar() {
  const shut = useTimeline((s) => s.shut);
  const folds = useMemo<Folds>(
    () => ({ isOpen: (k) => !shut.has(k), toggle: (k) => useTimeline.getState().toggleShut(k) }),
    [shut],
  );
  return (
    <MenuList name="timeline" folds={folds}>
      <Lists />
    </MenuList>
  );
}

function Lists() {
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
  const cast = castOf(doc.roster, doc.chapters);
  const threads = threadsOf(doc.threads, doc.chapters);
  const isSel = (kind: string, id: string) => selection?.kind === kind && selection.id === id;
  const remove = useRemove();
  const viewActs = (id: string): ItemActs => ({
    rename: { label: "Edit view", run: () => select({ kind: "view", id }) },
    remove: remove({ kind: "view", id }),
  });
  const chapterActs = (id: string): ItemActs => ({
    remove: remove({ kind: "chapter", id }),
  });

  return (
    <>
      <MenuSection
        title="Views"
        foldKey="views"
        reset={loaded}
        lead={
          <MenuRow
            label="Everything"
            active={!reading && !isFiltered(filter) && !viewId}
            layoutId="view-marker"
            onClick={() => {
              read(null);
              setFilter(NO_FOCUS, null);
            }}
          />
        }
      >
        {doc.views.map((v) => (
          <MenuRow
            key={v.id}
            label={v.name}
            active={!reading && viewId === v.id}
            layoutId="view-marker"
            editing={isSel("view", v.id)}
            onClick={() => {
              read(null);
              setFilter(v, v.id);
            }}
            acts={viewActs(v.id)}
          />
        ))}
      </MenuSection>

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
            d.threads.push({
              id,
              name: n,
              color: PALETTE[d.threads.length % PALETTE.length],
            });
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
                  ?.items.push({
                    id,
                    name: n,
                    color: PALETTE[items.length % PALETTE.length],
                  });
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

      <MenuSection
        title="Chapters"
        foldKey="chapters"
        reset={loaded}
        add={{ label: "New chapter", disabled: !loaded, run: newChapter }}
      >
        {doc.chapters.map((c) => (
          <MenuRow
            key={c.id}
            size="base"
            label={c.name}
            sub={c.when}
            active={isSel("chapter", c.id)}
            layoutId="chapter-marker"
            onClick={() => {
              const back = !!reading;
              read(null);
              select({ kind: "chapter", id: c.id });
              // coming back from the reader, the board has to be drawn first
              if (back) setTimeout(() => nav.toChapter(c.id), 60);
              else nav.toChapter(c.id);
            }}
            acts={chapterActs(c.id)}
          />
        ))}
      </MenuSection>
    </>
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
  /** `game`: from the game's manifest, so it can't be deleted here (it would come back). */
  items: { id: string; name: string; color: string; game?: boolean }[];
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
  const remove = useRemove();
  const picked = pickedIn(filter, dim);
  const editing = (page: Reading) =>
    selection?.kind === page.kind &&
    selection.id === page.id &&
    selection.cat === (page.kind === "item" ? page.cat : undefined);
  return (
    <MenuSection
      title={title}
      foldKey={dim}
      hint={hint}
      actions={actions}
      add={{ label: addHint, disabled: !loaded, onAdd }}
      reset={loaded}
    >
      {items.map((it) => {
        const page = pageOf(it.id);
        const on = samePage(reading, page);
        const active = reading ? on : picked.includes(it.id);
        const acts: ItemActs = {
          open: {
            icon: BookOpen,
            on,
            label: on ? "Back to the board" : `Read ${it.name} as a page`,
            run: () => read(on ? null : page),
          },
          rename: { label: `Edit ${noun}`, run: () => select(page) },
          remove: remove(page, page.kind === "char" ? "Remove" : "Delete"),
        };
        return (
          <MenuRow
            key={it.id}
            label={it.name}
            color={visible(it.color)}
            showIdle
            toggle
            active={active}
            faded={!reading && picked.length > 0 && !picked.includes(it.id)}
            editing={editing(page)}
            // while reading, a name reads that one instead (the board's focus can't be seen meanwhile), on the
            // same tab
            onClick={() => (reading ? read(page) : setFilter(togglePick(filter, dim, it.id), null))}
            acts={acts}
          />
        );
      })}
    </MenuSection>
  );
}

const EditButton = ({ label, onClick }: { label: string; onClick: () => void }) => (
  <IconButton icon={Pencil} size="sm" tooltipSide="right" label={label} onClick={onClick} />
);
