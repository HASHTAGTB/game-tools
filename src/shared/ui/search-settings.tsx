import { ArrowDown, ArrowUp, Check, GripVertical, Plus, X } from "lucide-react";
import {
  useEffect,
  useEffectEvent,
  useRef,
  useState,
  type PointerEvent as RPointerEvent,
} from "react";
import { createPortal } from "react-dom";
import { DEFAULT_FILTERS, sourceById, sourcesByTool, type SearchFilter } from "@/shared/lib/finder";
import { setSetting, useSettings } from "@/shared/lib/settings";
import { Button } from "@game-tools/ui/button";
import { cn } from "@game-tools/ui/cn";
import { IconButton } from "@game-tools/ui/icon-button";
import { MotionItem, MotionList, liftItem } from "@game-tools/ui/motion-list";
import { Switch } from "@game-tools/ui/switch";
import { Tooltip } from "@game-tools/ui/tooltip";

/* The settings popup's Search tab: the finder's filters (its chips), each a named list of sources in the order their
   hits are listed. Every source sits on the left, under its tool; the filters are stacked on the right in chip order.
   Drag a source into a filter (or within it, or to another), drag a row out of its filter to take it out, drag a
   filter by its handle to move it. Clicking a source adds it to the selected filter or takes it out; rows have
   up/down/take out on hover, so all of it works without dragging too. Picked from an options page, 2026-12-19. */

/** What's being dragged: a source (from the left, `from` null, or from a filter at `at`), or a filter. */
type Src =
  | { kind: "source"; id: string; from: string | null; at: number }
  | { kind: "filter"; id: string; at: number };
/** Where it would land: a filter's place `at` (a source), or the filters' place `at` (a filter). null: nowhere. */
type Over = { filter: string | null; at: number } | null;
type Drag = Src & {
  label: string;
  x: number;
  y: number;
  dx: number;
  dy: number;
  w: number;
  over: Over;
};

/** Rows that can move in a drop list: placed relative to the list (offsetTop), so a row Motion is still sliding
 *  doesn't throw off where a drop goes. */
const ITEM = "data-drag-item";
const NEW_NAME = "New filter";
/** Each column scrolls on its own, so every source stays in reach of every filter. */
const column = "flex max-h-[min(34rem,calc(100vh-14rem))] flex-col overflow-y-auto pr-1";

export function SearchSettings() {
  const s = useSettings();
  const filters = s.searchFilters;
  const [selected, setSelected] = useState<string | undefined>(filters[0]?.id);
  const sel = filters.find((f) => f.id === selected) ?? filters[0];
  const save = (next: SearchFilter[]) => void setSetting("searchFilters", next);
  const edit = (id: string, fn: (f: SearchFilter) => SearchFilter) =>
    save(filters.map((f) => (f.id === id ? fn(f) : f)));

  const root = useRef<HTMLDivElement>(null);
  const scroller = useRef<HTMLDivElement>(null);
  const { drag, start, moved } = useDragSort(root, scroller, (d) => {
    if (d.kind === "filter") {
      const f = filters.find((x) => x.id === d.id);
      if (f) save(filtersView(filters, d).map((x) => (x === null ? f : x)));
      return;
    }
    if (!d.from && !d.over) return;
    save(filters.map((f) => ({ ...f, sources: sourcesView(f, d).map((r) => r.id) })));
    if (d.over?.filter) setSelected(d.over.filter);
  });

  /** Click on a source: in the selected filter or out of it. */
  const toggle = (id: string) => {
    if (moved() || !sel) return;
    edit(sel.id, (f) => ({
      ...f,
      sources: f.sources.includes(id) ? f.sources.filter((x) => x !== id) : [...f.sources, id],
    }));
  };
  const add = () => {
    const id = `f${Date.now().toString(36)}`;
    save([...filters, { id, name: NEW_NAME, sources: [] }]);
    setSelected(id);
  };
  const used = (id: string) => filters.filter((f) => f.sources.includes(id)).length;

  return (
    <div ref={root} className="flex flex-col gap-3">
      <div className="grid grid-cols-[13rem_minmax(0,1fr)] gap-5">
        <div className={cn(column, "gap-2")}>
          <div>
            <p className="font-sans text-sm font-semibold text-paper">Sources</p>
            <p className="font-talk text-xs leading-snug text-taupe">
              Drag into a filter. Click: into or out of{" "}
              <span className="text-bone">{sel?.name || "the selected filter"}</span>.
            </p>
          </div>
          {sourcesByTool().map((t) => (
            <div key={t.tool} className="flex flex-col gap-0.5">
              <p className="pt-1 font-sans text-xs text-taupe">{t.name}</p>
              {t.sources.map((src) => {
                const inSel = sel?.sources.includes(src.id) ?? false;
                const n = used(src.id);
                return (
                  <Tooltip key={src.id} side="left" label={src.hint ?? src.label}>
                    <button
                      type="button"
                      onPointerDown={(e) =>
                        start(e, { kind: "source", id: src.id, from: null, at: -1 }, src.label)
                      }
                      onClick={() => toggle(src.id)}
                      aria-pressed={inSel}
                      className={cn(
                        "flex h-7 touch-none cursor-grab items-center gap-2 rounded-md border px-2 text-left font-sans text-sm transition-colors select-none",
                        inSel
                          ? "border-caramel/60 bg-caramel/12"
                          : "border-ink-line bg-ink-2 hover:border-taupe",
                        n ? "text-paper" : "text-taupe",
                      )}
                    >
                      <span className="min-w-0 flex-1 truncate">{src.label}</span>
                      {inSel && <Check className="h-3.5 w-3.5 shrink-0 text-caramel" />}
                      {!n && <span className="font-talk text-[11px] text-taupe">unused</span>}
                    </button>
                  </Tooltip>
                );
              })}
            </div>
          ))}
        </div>

        <div ref={scroller} className={cn(column, "min-w-0 gap-2")}>
          <div>
            <p className="font-sans text-sm font-semibold text-paper">Filters, in chip order</p>
            <p className="font-talk text-xs leading-snug text-taupe">
              Each is a chip in the finder; its hits are listed top to bottom.
            </p>
          </div>
          <div data-drop="filters" className="relative flex flex-col gap-2">
            <MotionList>
              {filtersView(filters, drag).map((f, i) => {
                const card = f ?? filters.find((x) => x.id === drag?.id);
                if (!card) return null;
                return (
                  <FilterCard
                    key={card.id}
                    filter={card}
                    at={i}
                    placeholder={f === null}
                    selected={card.id === sel?.id}
                    canDelete={filters.length > 1}
                    drag={drag}
                    onSelect={() => setSelected(card.id)}
                    onStart={start}
                    onEdit={(fn) => edit(card.id, fn)}
                    onDelete={() => {
                      save(filters.filter((x) => x.id !== card.id));
                      if (card.id === sel?.id)
                        setSelected(filters.find((x) => x.id !== card.id)?.id);
                    }}
                  />
                );
              })}
            </MotionList>
          </div>
          <Button variant="quiet" size="sm" className="self-start" onClick={add}>
            <Plus className="h-4 w-4" />
            New filter
          </Button>
        </div>
      </div>

      <div className="flex flex-wrap items-center justify-between gap-2 border-t border-ink-line pt-3">
        <label className="flex items-center gap-2">
          <Switch
            checked={s.searchCurrentFirst}
            onCheckedChange={(v) => void setSetting("searchCurrentFirst", v)}
          />
          <span className="font-sans text-sm text-paper">
            Inside each filter, the tool you're in first
          </span>
        </label>
        <Button variant="ghost" size="sm" onClick={() => save(DEFAULT_FILTERS)}>
          Back to the defaults
        </Button>
      </div>

      {drag &&
        createPortal(
          <div
            aria-hidden
            style={{ left: drag.x - drag.dx, top: drag.y - drag.dy, width: drag.w }}
            className="pointer-events-none fixed z-[100] flex h-7 -rotate-[1.5deg] items-center gap-2 rounded-md border border-taupe bg-ink-line px-2 font-sans text-sm text-paper shadow-panel"
          >
            <span className="min-w-0 flex-1 truncate">{drag.label}</span>
            {drag.kind === "source" && drag.from && !drag.over && (
              <span className="shrink-0 font-talk text-[11px] text-coral">Drop to take out</span>
            )}
          </div>,
          document.body,
        )}
    </div>
  );
}

/** One filter: its name, its sources in order, and where a dragged source would land (a dashed row). */
function FilterCard({
  filter,
  at,
  placeholder,
  selected,
  canDelete,
  drag,
  onSelect,
  onStart,
  onEdit,
  onDelete,
}: {
  filter: SearchFilter;
  at: number;
  /** the filter itself is being dragged: this is where it would land */
  placeholder: boolean;
  selected: boolean;
  canDelete: boolean;
  drag: Drag | null;
  onSelect: () => void;
  onStart: (e: RPointerEvent, src: Src, label: string) => void;
  onEdit: (fn: (f: SearchFilter) => SearchFilter) => void;
  onDelete: () => void;
}) {
  const rows = sourcesView(filter, drag);
  const n = filter.sources.length;
  const move = (i: number, by: -1 | 1, el: Element | null) => {
    liftItem(el);
    onEdit((f) => {
      const list = f.sources.slice();
      [list[i], list[i + by]] = [list[i + by], list[i]];
      return { ...f, sources: list };
    });
  };
  return (
    <MotionItem
      as="div"
      {...(placeholder ? {} : { [ITEM]: "" })}
      onClick={onSelect}
      className={cn(
        "rounded-lg border bg-ink-2 px-2 pt-1 pb-2",
        placeholder
          ? "border-dashed border-caramel bg-caramel/8 opacity-70"
          : selected
            ? "border-caramel/70"
            : "border-ink-line",
      )}
    >
      <div className="group flex items-center gap-1">
        <span
          title="Drag to move this filter"
          onPointerDown={(e) => onStart(e, { kind: "filter", id: filter.id, at }, filter.name)}
          className="flex h-7 w-5 shrink-0 touch-none cursor-grab items-center justify-center text-taupe select-none hover:text-paper"
        >
          <GripVertical className="h-4 w-4" />
        </span>
        <NameInput
          value={filter.name}
          onFocus={onSelect}
          onChange={(name) => onEdit((f) => ({ ...f, name }))}
        />
        <span className="shrink-0 px-1 font-talk text-xs text-taupe">
          {n === 1 ? "1 source" : `${n} sources`}
        </span>
        <span className="opacity-0 transition-opacity group-focus-within:opacity-100 group-hover:opacity-100">
          <IconButton
            icon={X}
            size="sm"
            tone="danger"
            label="Delete filter"
            disabled={!canDelete}
            onClick={(e) => {
              e.stopPropagation();
              onDelete();
            }}
          />
        </span>
      </div>
      <div
        data-drop="sources"
        data-filter={filter.id}
        className="relative mt-0.5 flex min-h-7 flex-col gap-0.5"
      >
        <MotionList>
          {rows.map((r, i) => {
            const src = sourceById(r.id);
            if (!src) return null;
            const real = filter.sources.indexOf(r.id);
            return (
              <MotionItem
                key={r.id}
                as="div"
                {...(r.placeholder ? {} : { [ITEM]: "" })}
                onPointerDown={
                  r.placeholder
                    ? undefined
                    : (e: RPointerEvent) =>
                        onStart(
                          e,
                          { kind: "source", id: r.id, from: filter.id, at: real },
                          src.label,
                        )
                }
                className={cn(
                  "group flex h-7 items-center gap-2 rounded-md pr-0.5 pl-1.5 select-none",
                  r.placeholder
                    ? "border border-dashed border-caramel bg-caramel/8 text-caramel"
                    : "touch-none cursor-grab bg-ink-3 text-paper",
                )}
              >
                <span className="w-4 shrink-0 text-right font-talk text-[11px] text-taupe">
                  {i + 1}
                </span>
                <span className="min-w-0 flex-1 truncate font-sans text-sm">{src.label}</span>
                {!r.placeholder && (
                  <span className="flex opacity-0 transition-opacity group-focus-within:opacity-100 group-hover:opacity-100">
                    <IconButton
                      icon={ArrowUp}
                      size="sm"
                      label="Move up"
                      disabled={real === 0}
                      onClick={(e) => move(real, -1, e.currentTarget)}
                    />
                    <IconButton
                      icon={ArrowDown}
                      size="sm"
                      label="Move down"
                      disabled={real === n - 1}
                      onClick={(e) => move(real, 1, e.currentTarget)}
                    />
                    <IconButton
                      icon={X}
                      size="sm"
                      label="Take out"
                      onClick={() =>
                        onEdit((f) => ({ ...f, sources: f.sources.filter((x) => x !== r.id) }))
                      }
                    />
                  </span>
                )}
              </MotionItem>
            );
          })}
        </MotionList>
        {!rows.length && (
          <p className="flex h-7 items-center pl-6 font-talk text-xs text-taupe">
            Drop sources here (a filter with none has no chip)
          </p>
        )}
      </div>
    </MotionItem>
  );
}

/** A filter's name: typed freely, saved when you leave it or press Enter. */
function NameInput({
  value,
  onChange,
  onFocus,
}: {
  value: string;
  onChange: (v: string) => void;
  onFocus: () => void;
}) {
  const [text, setText] = useState<string | null>(null);
  const commit = () => {
    if (text !== null && text.trim() !== value) onChange(text.trim() || value);
    setText(null);
  };
  return (
    <input
      value={text ?? value}
      aria-label="Filter name"
      onFocus={onFocus}
      onChange={(e) => setText(e.target.value)}
      onBlur={commit}
      onKeyDown={(e) => {
        if (e.key === "Enter") e.currentTarget.blur();
        if (e.key === "Escape" && text !== null) {
          e.stopPropagation();
          setText(null);
        }
      }}
      className="h-7 min-w-0 flex-1 rounded-md border border-transparent bg-transparent px-1.5 font-sans text-[15px] font-semibold text-paper transition-colors hover:border-ink-line focus:border-caramel focus:bg-ink focus:outline-hidden"
    />
  );
}

// ---------------------------------------------------------------- what's shown while dragging

/** A filter's rows as they'd be if the dragged source landed where it's over: taken from where it was, shown (as a
 *  placeholder) where it would go. */
function sourcesView(f: SearchFilter, d: Drag | null): { id: string; placeholder?: boolean }[] {
  let list = f.sources.slice();
  if (d?.kind !== "source") return list.map((id) => ({ id }));
  if (d.from === f.id) list.splice(d.at, 1);
  if (d.over?.filter !== f.id) return list.map((id) => ({ id }));
  list = list.filter((x) => x !== d.id);
  const at = Math.min(d.over.at, list.length);
  return [
    ...list.slice(0, at).map((id) => ({ id })),
    { id: d.id, placeholder: true },
    ...list.slice(at).map((id) => ({ id })),
  ];
}

/** The filters as they'd be if the dragged one landed where it's over: null marks its place. */
function filtersView(filters: SearchFilter[], d: Drag | null): (SearchFilter | null)[] {
  if (d?.kind !== "filter") return filters;
  const rest = filters.filter((f) => f.id !== d.id);
  const at = Math.min(d.over?.at ?? d.at, rest.length);
  return [...rest.slice(0, at), null, ...rest.slice(at)];
}

// ---------------------------------------------------------------- dragging

/** Dragging with the pointer (mouse, pen or touch) inside `root`: starts after a few pixels, so a click stays a
 *  click; `moved()` says the click that ends a drag isn't one. Near the scroller's top or bottom edge it scrolls. */
function useDragSort(
  root: React.RefObject<HTMLElement | null>,
  scroller: React.RefObject<HTMLElement | null>,
  onDrop: (d: Drag) => void,
) {
  const [drag, setDrag] = useState<Drag | null>(null);
  const pending = useRef<{
    src: Src;
    label: string;
    x: number;
    y: number;
    dx: number;
    dy: number;
    w: number;
  } | null>(null);
  const dragged = useRef(false);

  const start = (e: RPointerEvent, src: Src, label: string) => {
    if (e.button !== 0) return;
    const t = e.target as Element;
    // the row's own buttons and the name field are for clicking and typing
    const button = t.closest("button");
    if (t.closest("input") || (button && button !== e.currentTarget)) return;
    // a filter's handle drags the whole card
    const r = (
      src.kind === "filter"
        ? (e.currentTarget.closest("[data-motion-item]") ?? e.currentTarget)
        : e.currentTarget
    ).getBoundingClientRect();
    pending.current = {
      src,
      label,
      x: e.clientX,
      y: e.clientY,
      dx: e.clientX - r.left,
      dy: e.clientY - r.top,
      w: Math.min(r.width, 260),
    };
  };

  const move = useEffectEvent((e: PointerEvent) => {
    const p = pending.current;
    if (!p) return;
    if (!drag) {
      if (Math.hypot(e.clientX - p.x, e.clientY - p.y) < 5) return;
      dragged.current = true;
      const src = p.src;
      const over: Over =
        src.kind === "filter"
          ? { filter: null, at: src.at }
          : src.from
            ? { filter: src.from, at: src.at }
            : null;
      setDrag({
        ...src,
        label: p.label,
        x: e.clientX,
        y: e.clientY,
        dx: p.dx,
        dy: p.dy,
        w: p.w,
        over,
      });
      return;
    }
    e.preventDefault();
    const sc = scroller.current;
    if (sc) {
      const r = sc.getBoundingClientRect();
      if (e.clientY < r.top + 32) sc.scrollTop -= 14;
      else if (e.clientY > r.bottom - 32) sc.scrollTop += 14;
    }
    setDrag({ ...drag, x: e.clientX, y: e.clientY, over: overAt(drag, e.clientX, e.clientY) });
  });

  const up = useEffectEvent(() => {
    pending.current = null;
    if (drag) onDrop(drag);
    setDrag(null);
    // the click that ends a drag comes right after this
    setTimeout(() => (dragged.current = false), 0);
  });

  /** The list under the pointer and the place in it. */
  const overAt = (d: Drag, x: number, y: number): Over => {
    // every drop list is in the filters' column: parts of it scrolled out of sight don't count
    const box = scroller.current?.getBoundingClientRect();
    if (!box || x < box.left - 12 || x > box.right + 12 || y < box.top || y > box.bottom)
      return d.kind === "filter" ? d.over : null;
    const kind = d.kind === "filter" ? "filters" : "sources";
    const lists = Array.from(
      root.current?.querySelectorAll<HTMLElement>(`[data-drop="${kind}"]`) ?? [],
    );
    const pad = 12;
    const list = lists.find((el) => {
      const r = el.getBoundingClientRect();
      return x >= r.left - pad && x <= r.right + pad && y >= r.top - pad && y <= r.bottom + pad;
    });
    if (!list) return d.kind === "filter" ? d.over : null;
    const top = list.getBoundingClientRect().top;
    const rows = Array.from(list.querySelectorAll<HTMLElement>(`:scope > [${ITEM}]`));
    const at = rows.filter((el) => el.offsetTop + el.offsetHeight / 2 < y - top).length;
    return { filter: list.dataset.filter ?? null, at };
  };

  useEffect(() => {
    const onMove = (e: PointerEvent) => move(e);
    const onUp = () => up();
    window.addEventListener("pointermove", onMove);
    window.addEventListener("pointerup", onUp);
    window.addEventListener("pointercancel", onUp);
    return () => {
      window.removeEventListener("pointermove", onMove);
      window.removeEventListener("pointerup", onUp);
      window.removeEventListener("pointercancel", onUp);
    };
  }, []);

  return { drag, start, moved: () => dragged.current };
}
