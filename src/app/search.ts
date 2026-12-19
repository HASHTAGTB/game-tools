import { lineMatches, topHits, type LineHit } from "@/shared/lib/fuzzy";
import type { FinderItem, SearchSource } from "@/shared/lib/finder";
import { isUnder } from "@/shared/lib/paths";
import { DEV_SCENE_DIR, GAME_DIR, NEW_SCENE_DIR, NOTES_DIR } from "@/shared/lib/places";
import { loadTexts, textOf } from "@/shared/lib/textCache";
import { walkFiles } from "@/shared/lib/workspace";
import { pathItem, recentFiles, VIEW_KEYS } from "@/shared/vault/finder";
import { openerFor } from "./fileTools";
import { TOOLS } from "./tools";

/** Every source the finder (Ctrl+K) searches; the settings' filters say which chip lists which, in what order.
 *  Notes and scenes come straight from the files (their tool may not be open); the Timeline's and the Prompt
 *  Builder's sources come with their code, which is only loaded once the finder needs them. */

/** The files of one kind under some folders, listed again each time the finder opens. */
function fileList(dirs: string[], ext: string) {
  let paths: string[] = [];
  return {
    paths: () => paths,
    load: async () => {
      // only these folders: the whole workspace (images, sounds) would be walked for nothing
      const found = await Promise.all(dirs.map((d) => walkFiles(d).catch(() => [])));
      paths = found.flat().filter((p) => p.endsWith(ext) && dirs.some((d) => isUnder(p, d)));
    },
  };
}

const open = (p: string) => openerFor(p)?.open();

/** Files by name (or by `title`); nothing typed in their tool: the ones opened there lately. */
function fileTitles(
  o: Pick<SearchSource, "id" | "tool" | "label" | "hint">,
  files: ReturnType<typeof fileList>,
  root: string,
  viewKey: string,
  load: () => Promise<unknown>,
  title?: (p: string) => string,
): SearchSource {
  const item = (p: string, q: string) => pathItem(p, q, () => open(p), { root, title: title?.(p) });
  const get = (p: string) => (files.paths().includes(p) ? item(p, "") : null);
  return {
    ...o,
    load,
    search: (q) =>
      topHits(
        files.paths().flatMap((p) => item(p, q) ?? []),
        40,
      ),
    get,
    suggest: () => recentFiles(viewKey).flatMap((p) => get(p) ?? []),
  };
}

/** Files by what's in them: every word as typed, each line they're on a hit with a snippet of it; a pick goes there
 *  (`go` gets the line hit: `at` where in the text, `line` which line). */
function fileContent(
  o: Pick<SearchSource, "id" | "tool" | "label" | "hint">,
  files: ReturnType<typeof fileList>,
  root: string,
  go: (p: string, hit: LineHit, q: string) => void,
  title?: (p: string) => string,
): SearchSource {
  return {
    ...o,
    load: async () => {
      await files.load();
      await loadTexts(files.paths());
    },
    search: (q) => {
      const hits: (FinderItem & { score: number })[] = [];
      for (const p of files.paths()) {
        const t = textOf(p);
        const lines = t ? lineMatches(t.text, q, t.low) : [];
        if (!lines.length) continue;
        const at = { root, title: title?.(p) };
        // a file whose name also matches comes first (its lines stay together and in order: the sort is stable)
        const score = pathItem(p, q, () => {}, at) ? 1 : 0;
        for (const l of lines) {
          const it = pathItem(p, "", () => go(p, l, q), at);
          if (it) hits.push({ ...it, key: `${p}\n${l.line}`, snippet: l, score });
        }
      }
      return topHits(hits, CONTENT_HITS);
    },
  };
}

/** The most lines one content source lists. */
const CONTENT_HITS = 200;

// ---------------------------------------------------------------- notes

const notes = fileList([NOTES_DIR], ".md");
const NOTES = TOOLS.notes.path;

/** Opens the note with the word found at `at` selected. */
function goToNote(p: string, { at }: LineHit, q: string) {
  open(p);
  void import("@/shared/vault/jump").then((j) => j.whenOpen(p, (v) => j.selectWord(v, at, q)));
}

// ---------------------------------------------------------------- scenes

const storyScenes = fileList([NEW_SCENE_DIR], ".rpy");
const devScenes = fileList([DEV_SCENE_DIR], ".rpy");
const SCENES = TOOLS.scenes.path;
/** The scenes' titles from their `## title:` lines, as the Scenes list shows them (else the file name). */
const sceneTitles = new Map<string, string>();
const sceneTitle = (p: string) => sceneTitles.get(p) ?? "";

/** One folder's scenes and their titles: the titles need the files' text (kept for the line search too). */
const loadScenes = (files: ReturnType<typeof fileList>) => async () => {
  await files.load();
  const [{ readInfo }] = await Promise.all([
    import("@/tools/scenes/lib/header"),
    loadTexts(files.paths()),
  ]);
  for (const p of files.paths()) {
    const t = textOf(p);
    const title = t && readInfo(t.text).title;
    if (title) sceneTitles.set(p, title);
    else sceneTitles.delete(p);
  }
};

/** Opens the scene and points at the line found. */
function goToLine(p: string, { line }: LineHit) {
  open(p);
  void import("@/tools/scenes/lib/jump").then((j) => j.jumpToLine(p, line + 1));
}

// ---------------------------------------------------------------- the tools with their own code

/** A source whose search comes with its tool's code (`from`), loaded the first time it's needed. */
function lazy(
  o: Pick<SearchSource, "id" | "tool" | "label" | "hint">,
  from: () => Promise<SearchSource[]>,
): SearchSource {
  let real: SearchSource | undefined;
  return {
    ...o,
    load: async () => {
      real ??= (await from()).find((s) => s.id === o.id);
      await real?.load?.();
    },
    search: (q) => real?.search(q) ?? [],
    get: (k) => real?.get?.(k) ?? null,
    suggest: () => real?.suggest?.() ?? [],
  };
}

const timeline = async () => (await import("@/tools/timeline/lib/finder")).timelineSources;
const prompts = async () => (await import("@/tools/prompt-builder/lib/finder")).promptSources;
const TIMELINE = TOOLS.timeline.path;
const PROMPTS = TOOLS.promptBuilder.path;

/** Scene lines: each line with the words, a pick points at it. */
const sceneLines = (
  o: Pick<SearchSource, "id" | "label" | "hint">,
  files: ReturnType<typeof fileList>,
) => ({
  ...fileContent({ ...o, tool: SCENES }, files, GAME_DIR, goToLine, sceneTitle),
  load: loadScenes(files),
});

/** In the order the settings list them under each tool. */
export const SOURCES: SearchSource[] = [
  fileTitles(
    {
      id: "note-names",
      tool: NOTES,
      label: "Note names",
      hint: "Notes by file name",
    },
    notes,
    NOTES_DIR,
    VIEW_KEYS.notes,
    notes.load,
  ),
  fileContent(
    {
      id: "note-text",
      tool: NOTES,
      label: "Note text",
      hint: "What the notes say",
    },
    notes,
    NOTES_DIR,
    goToNote,
  ),
  fileTitles(
    {
      id: "story-scenes",
      tool: SCENES,
      label: "Story scenes",
      hint: "The scenes in scenes/, by title or file name",
    },
    storyScenes,
    GAME_DIR,
    VIEW_KEYS.scenes,
    loadScenes(storyScenes),
    sceneTitle,
  ),
  fileTitles(
    {
      id: "dev-scenes",
      tool: SCENES,
      label: "Dev scenes",
      hint: "The test scenes in dev/, by title or file name",
    },
    devScenes,
    GAME_DIR,
    VIEW_KEYS.scenes,
    loadScenes(devScenes),
    sceneTitle,
  ),
  sceneLines(
    {
      id: "story-lines",
      label: "Story scene lines",
      hint: "Lines in the story scenes",
    },
    storyScenes,
  ),
  sceneLines(
    {
      id: "dev-lines",
      label: "Dev scene lines",
      hint: "Lines in the dev scenes",
    },
    devScenes,
  ),
  lazy(
    {
      id: "tl-pages",
      tool: TIMELINE,
      label: "Timeline pages",
      hint: "Characters, threads and every category's pages, by name or alias",
    },
    timeline,
  ),
  lazy(
    {
      id: "tl-events",
      tool: TIMELINE,
      label: "Timeline events",
      hint: "Events by title or who's in them",
    },
    timeline,
  ),
  lazy(
    {
      id: "tl-page-notes",
      tool: TIMELINE,
      label: "Page notes",
      hint: "What the pages' notes say",
    },
    timeline,
  ),
  lazy(
    {
      id: "tl-event-notes",
      tool: TIMELINE,
      label: "Event notes",
      hint: "What the events' notes say",
    },
    timeline,
  ),
  lazy(
    {
      id: "pb-characters",
      tool: PROMPTS,
      label: "Prompt characters",
      hint: "Prompt Builder characters by name",
    },
    prompts,
  ),
  lazy(
    {
      id: "pb-base",
      tool: PROMPTS,
      label: "Base tags",
      hint: "Tags in each character's base list",
    },
    prompts,
  ),
  lazy(
    {
      id: "pb-presets",
      tool: PROMPTS,
      label: "Preset tags",
      hint: "Tags in the presets",
    },
    prompts,
  ),
  lazy(
    {
      id: "pb-toggles",
      tool: PROMPTS,
      label: "Toggle tags",
      hint: "Tags in the toggles",
    },
    prompts,
  ),
];
