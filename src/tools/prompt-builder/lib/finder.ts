import { crossLinks } from "@/shared/lib/crossLinks";
import { fuzzyMatch, nfc, topHits } from "@/shared/lib/fuzzy";
import type { FinderFilter, FinderItem } from "@/shared/lib/finder";
import { usePromptBuilder } from "../state";
import { listLabel } from "./prompt";
import type { Character, ListKey } from "./types";

/** The Prompt Builder's finder filters: characters by name, and tags (which character and list they're in). They
 *  also serve Everywhere from the other tools: a pick there opens the Prompt Builder first. */

// loaded again after the data folder changed: the other tools' Everywhere would search the old one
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

const characters: FinderFilter = {
  id: "characters",
  label: "Characters",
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

/** Every tag list of a character, with its key. */
function listsOf(c: Character): { key: ListKey; tags: string[] }[] {
  return [
    { key: { kind: "base" }, tags: c.base },
    ...c.categories.flatMap((cat) =>
      cat.presets.map((p) => ({
        key: { kind: "preset", cat: cat.id, preset: p.id } as ListKey,
        tags: p.tags,
      })),
    ),
    ...c.toggles.map((t) => ({ key: { kind: "toggle", id: t.id } as ListKey, tags: t.tags })),
  ];
}

const tags: FinderFilter = {
  id: "tags",
  label: "Tags",
  load: ready,
  search: (q) => {
    const hits: (FinderItem & { score: number })[] = [];
    for (const c of usePromptBuilder.getState().chars)
      for (const l of listsOf(c))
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
};

/** The Prompt Builder's own filters, in chip order. */
export const promptFilters: FinderFilter[] = [characters, tags];
