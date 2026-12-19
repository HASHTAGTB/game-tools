import { crossLinks } from "@/shared/lib/crossLinks";
import { fuzzyMatch, nfc, topHits } from "@/shared/lib/fuzzy";
import type { FinderItem, SearchSource } from "@/shared/lib/finder";
import { usePromptBuilder } from "../state";
import { listLabel } from "./prompt";
import type { Character, ListKey } from "./types";

/** The Prompt Builder's sources for the finder: characters by name, and their tags (base, presets, toggles: which
 *  character and list they're in). A pick from another tool opens the Prompt Builder first. */

const TOOL = "/prompt-builder";
// loaded again after the data folder changed: the finder would search the old one
const ready = () => usePromptBuilder.getState().ensure();

function open(id: string, list?: ListKey) {
  const st = usePromptBuilder.getState();
  st.select(id);
  if (list) st.setActiveKey(list);
  crossLinks.goTo("/prompt-builder");
}

const charItem = (c: Character, marks?: number[]): FinderItem => ({
  key: c.id,
  title: nfc(c.name),
  marks,
  pick: () => open(c.id),
});

const characters: SearchSource = {
  id: "pb-characters",
  tool: TOOL,
  label: "Prompt characters",
  load: ready,
  search: (q) =>
    topHits(
      usePromptBuilder.getState().chars.flatMap((c) => {
        const m = fuzzyMatch(c.name, q);
        return m ? [{ ...charItem(c, m.marks), score: m.score }] : [];
      }),
      40,
    ),
  get: (id) => {
    const c = usePromptBuilder.getState().chars.find((x) => x.id === id);
    return c ? charItem(c) : null;
  },
  suggest: () =>
    usePromptBuilder
      .getState()
      .chars.slice(0, 5)
      .map((c) => charItem(c)),
};

type Lists = "base" | "presets" | "toggles";

/** A character's tag lists of one kind, with their keys. */
function listsOf(c: Character, kind: Lists): { key: ListKey; tags: string[] }[] {
  if (kind === "base") return [{ key: { kind: "base" }, tags: c.base }];
  if (kind === "toggles")
    return c.toggles.map((t) => ({ key: { kind: "toggle", id: t.id } as ListKey, tags: t.tags }));
  return c.categories.flatMap((cat) =>
    cat.presets.map((p) => ({
      key: { kind: "preset", cat: cat.id, preset: p.id } as ListKey,
      tags: p.tags,
    })),
  );
}

/** The tags of one kind of list: which character and list they're in. */
const tags = (id: string, label: string, kind: Lists): SearchSource => ({
  id,
  tool: TOOL,
  label,
  load: ready,
  search: (q) => {
    const hits: (FinderItem & { score: number })[] = [];
    for (const c of usePromptBuilder.getState().chars)
      for (const l of listsOf(c, kind))
        l.tags.forEach((tag, i) => {
          const m = fuzzyMatch(tag, q);
          if (m)
            hits.push({
              key: `${c.id}\n${JSON.stringify(l.key)}\n${i}`,
              title: nfc(tag),
              marks: m.marks,
              detail: `${c.name} · ${listLabel(c, l.key)}`,
              score: m.score,
              pick: () => open(c.id, l.key),
            });
        });
    return topHits(hits, 50);
  },
});

/** The Prompt Builder's sources (app/search.ts says how the finder and the settings show them). */
export const promptSources: SearchSource[] = [
  characters,
  tags("pb-base", "Base tags", "base"),
  tags("pb-presets", "Preset tags", "presets"),
  tags("pb-toggles", "Toggle tags", "toggles"),
];
