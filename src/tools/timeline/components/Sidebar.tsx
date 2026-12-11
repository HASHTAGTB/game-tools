import { BookOpen, Pencil, SquarePlus } from "lucide-react";
import { uniqueId } from "@/shared/lib/utils";
import { AddField } from "@game-tools/ui/field";
import { MenuGroup, MenuItem, MenuRule } from "@game-tools/ui/menu";
import { MotionFollow, MotionList } from "@game-tools/ui/motion-list";
import { IconButton } from "@game-tools/ui/icon-button";
import { visible } from "../lib/colors";
import { castOf, isFiltered, threadsOf } from "../lib/model";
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

/** The sidebar's lists, like the game's menu: a vertical rule with text links. Characters and threads are focus toggles;
 *  the pencil edits. */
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
  const cast = castOf(doc.roster, doc.chapters);
  const threads = threadsOf(doc.threads, doc.chapters);
  const isReading = (kind: "thread" | "char", id: string) =>
    reading?.kind === kind && reading.id === id;
  // while reading, a name reads that one instead (the board's focus can't be seen meanwhile)
  const toggle = (key: "chars" | "threads", id: string) =>
    reading
      ? read({ kind: key === "chars" ? "char" : "thread", id })
      : setFilter(
          {
            [key]: filter[key].includes(id)
              ? filter[key].filter((x) => x !== id)
              : [...filter[key], id],
          },
          null,
        );
  const isSel = (kind: string, id: string) => selection?.kind === kind && selection.id === id;

  return (
    <div className="space-y-7 px-6">
      <MenuGroup title="Views">
        <MenuRule>
          <MenuItem
            label="Everything"
            active={!reading && !isFiltered(filter) && !viewId}
            layoutId="view-marker"
            onClick={() => {
              read(null);
              setFilter({ chars: [], threads: [], hideOthers: false }, null);
            }}
          />
          <MotionList reset={loaded}>
            {doc.views.map((v) => (
              <MenuItem
                key={v.id}
                label={v.name}
                active={!reading && viewId === v.id}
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

      <MenuGroup title="Characters" hint="Click to focus">
        <MenuRule>
          <MotionList reset={loaded}>
            {cast.map((c) => (
              <MenuItem
                key={c.id}
                label={c.name}
                color={visible(c.color)}
                showIdle
                toggle
                active={reading ? isReading("char", c.id) : filter.chars.includes(c.id)}
                faded={!reading && filter.chars.length > 0 && !filter.chars.includes(c.id)}
                editing={isSel("char", c.id)}
                onClick={() => toggle("chars", c.id)}
                actions={
                  <>
                    <ReadButton
                      label={`Read ${c.name} as a page`}
                      on={isReading("char", c.id)}
                      onClick={() =>
                        read(isReading("char", c.id) ? null : { kind: "char", id: c.id })
                      }
                    />
                    <EditButton
                      label="Edit character"
                      onClick={() => select({ kind: "char", id: c.id })}
                    />
                  </>
                }
              />
            ))}
          </MotionList>
        </MenuRule>
        <MotionFollow>
          <AddField
            className="ml-4 mt-2"
            placeholder="New character"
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
        </MotionFollow>
      </MenuGroup>

      <MenuGroup title="Threads">
        <MenuRule>
          <MotionList reset={loaded}>
            {threads.map((t) => (
              <MenuItem
                key={t.id}
                label={t.name}
                color={visible(t.color)}
                showIdle
                toggle
                active={reading ? isReading("thread", t.id) : filter.threads.includes(t.id)}
                faded={!reading && filter.threads.length > 0 && !filter.threads.includes(t.id)}
                editing={isSel("thread", t.id)}
                onClick={() => toggle("threads", t.id)}
                actions={
                  <>
                    <ReadButton
                      label={`Read ${t.name} as a page`}
                      on={isReading("thread", t.id)}
                      onClick={() =>
                        read(isReading("thread", t.id) ? null : { kind: "thread", id: t.id })
                      }
                    />
                    <EditButton
                      label="Edit thread"
                      onClick={() => select({ kind: "thread", id: t.id })}
                    />
                  </>
                }
              />
            ))}
          </MotionList>
        </MenuRule>
        <MotionFollow>
          <AddField
            className="ml-4 mt-2"
            placeholder="New thread (a storyline)"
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
        </MotionFollow>
      </MenuGroup>

      <MenuGroup
        title="Chapters"
        actions={
          <IconButton
            icon={SquarePlus}
            size="sm"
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
