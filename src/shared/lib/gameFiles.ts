import { parseLayout } from "./gameLayout";
import { MANIFEST_VERSION, type ChatGroup, type GameCharacter, type Manifest } from "./manifest";
import { extOf, joinPath, stem } from "./paths";
import { loadPatterns } from "./patterns";
import { GAME_DIR } from "./places";
import { asciiIdent, unixLines } from "./utils";
import { readText, walkFiles, writeText } from "./workspace";

/** Reads what the game defines straight from the Ren'Py project in the vault (`renpy/game`), on whichever backend the
 *  tools use:
 *
 *    characters    every `define x = Character(...)` in core/characters.rpy, with the name colour, the textbox colour
 *                  and pattern from core/gui/say.rpy and whether there is a narrator variant (x_n, so x can be POV)
 *    sprites       assets/images/char/<tag>/<tag>_<outfit>_<expression>[_<pose>].<ext>  →  {tag: {outfit: ["expression pose"]}}
 *    backgrounds   the other files in assets/images (named after the file)
 *    music         assets/audio, without not_used/ (those are `musicUnused`); `audioFiles` has every track's file
 *    transitions   Ren'Py's own plus the `define`s in core/transitions.rpy
 *    positions     the `transform`s in core/transitions.rpy
 *    layout        the screen, textbox, namebox, choices and phone (gameLayout.ts)
 *    labels        every label outside scenes/ and dev/ (the Scenes tool reads those itself)
 *    chats         the phone's group chats: `phone_group(id, title, [members])` in features/phone/content/chats/chats.rpy
 *    photos        assets/features/photos (named after the file, like the game declares them)
 *
 *  Only file names are needed from assets/, so it works on GitHub too (LFS only changes the contents). The images
 *  themselves are read on demand (assetUrl.ts). */

const ASSETS = `${GAME_DIR}/assets`;
const IMAGE_EXT = new Set([".png", ".jpg", ".jpeg", ".webp", ".avif"]);
const AUDIO_EXT = new Set([".mp3", ".ogg", ".opus", ".wav", ".flac"]);
/** Folders under renpy/game that hold no game code of interest (or the Scenes tool's own files). */
const SKIP_CODE = new Set(["scenes", "dev", "assets", "cache", "saves", "tl", "libs"]);

// Ren'Py's built-in transitions (renpy/common/00definitions.rpy), the ones a scene would use
const BUILTIN_TRANSITIONS = [
  "dissolve",
  "fade",
  "pixellate",
  "move",
  "ease",
  "moveinright",
  "moveinleft",
  "moveintop",
  "moveinbottom",
  "moveoutright",
  "moveoutleft",
  "moveouttop",
  "moveoutbottom",
  "easeinright",
  "easeinleft",
  "easeintop",
  "easeinbottom",
  "easeoutright",
  "easeoutleft",
  "easeouttop",
  "easeoutbottom",
  "zoomin",
  "zoomout",
  "zoominout",
  "vpunch",
  "hpunch",
  "blinds",
  "squares",
  "wipeleft",
  "wiperight",
  "wipeup",
  "wipedown",
  "slideleft",
  "slideright",
  "slideup",
  "slidedown",
  "pushright",
  "pushleft",
  "pushup",
  "pushdown",
  "irisin",
  "irisout",
];

const isImage = (f: string) => IMAGE_EXT.has(extOf(f));

/** Text of a game file with Unix line endings (Windows checkouts have \r\n); "" if it doesn't exist. */
const gameText = async (rel: string) =>
  unixLines((await readText(joinPath(GAME_DIR, rel)).catch(() => null)) ?? "");

/** Every file under `dir`, as paths relative to it; `skip`: folders (relative to it) not to look into. */
async function walk(dir: string, skip?: Set<string>): Promise<string[]> {
  const rel = (p: string) => p.slice(dir.length + 1);
  const files = await walkFiles(dir, (p) => !!skip?.has(rel(p))).catch(() => []);
  return files.map(rel);
}

/** The line without a trailing # comment (outside strings). */
function stripComment(line: string) {
  let quote: string | null = null;
  for (let i = 0; i < line.length; i++) {
    const ch = line[i];
    if (quote) {
      if (ch === quote && line[i - 1] !== "\\") quote = null;
    } else if (ch === '"' || ch === "'") quote = ch;
    else if (ch === "#") return line.slice(0, i);
  }
  return line;
}

/** Each character's textbox colour and pattern, from their `style <id>_window` in say.rpy. */
function readBoxes(sayRpy: string) {
  const boxes = new Map<string, { box: string; pattern: string | null; patternAsset?: string }>();
  // style rin_window is say_window:\n    background make_textbox_bg("#c97ec8cc", asset("gui/patterns/rin_icon"))
  const box =
    /^style (\w+)_window is say_window:\n\s+background make_textbox_bg\("(#[0-9a-fA-F]{6})[0-9a-fA-F]{0,2}"(?:,\s*(?:asset\()?"([^"]+)")?/gm;
  for (const m of sayRpy.matchAll(box)) {
    const asset = m[3];
    boxes.set(m[1], {
      box: m[2].toLowerCase(),
      pattern: asset ? stem(asset).replace(/_icon$/, "") : null,
      ...(asset && { patternAsset: asset }),
    });
  }
  return boxes;
}

/** A section header ("# Main characters"), not commented-out code or notes about it; null for those. */
function sectionOf(line: string) {
  const head = line.replace(/^[#\s]+/, "").trim();
  if (!head || /^(define|Verwendung|Dann|Variable)/.test(head) || head.includes("=")) return null;
  return head;
}

function parseCharacters(charactersRpy: string, sayRpy: string): GameCharacter[] {
  const boxes = readBoxes(sayRpy);
  const out: GameCharacter[] = [],
    narrators = new Set<string>();
  let group = "";
  for (const raw of charactersRpy.split("\n")) {
    const line = raw.trim();
    if (line.startsWith("#")) {
      group = sectionOf(line) ?? group;
      continue;
    }
    const m = /^define (\w+)\s*=\s*Character\((None|"[^"]*")(.*)\)\s*$/.exec(
      stripComment(line).trim(),
    );
    if (!m) continue;
    const [, id, name, rest] = m;
    if (name === "None") {
      narrators.add(id);
      continue;
    }
    const color = /color\s*=\s*"(#[0-9a-fA-F]{6})/.exec(rest)?.[1].toLowerCase() ?? null;
    out.push({
      id,
      name: name.slice(1, -1),
      color,
      group,
      pov: false,
      ...boxes.get(id),
    });
  }
  for (const c of out) c.pov = narrators.has(`${c.id}_n`);
  return out;
}

function parseTransitions(transitionsRpy: string) {
  const defs = [...transitionsRpy.matchAll(/^\s*define (\w+)\s*=\s*(.*?)\s*$/gm)];
  const defined = defs.map((m) => m[1]);
  const transitionDefs = Object.fromEntries(defs.map((m) => [m[1], m[2]]));
  const positions: Manifest["positions"] = [];
  for (const m of transitionsRpy.matchAll(
    /^transform (\w+)(?:\(([^)]*)\))?:\n((?:[ \t]+.*\n?|[ \t]*\n)*)/gm,
  )) {
    const params: Record<string, number> = {};
    for (const p of (m[2] ?? "").split(",")) {
      const i = p.indexOf("=");
      if (i >= 0) params[p.slice(0, i).trim()] = Number(p.slice(i + 1));
    }
    // `zoom 0.575` / `xalign 0.5 yalign 1.0`: the plain numbers the body sets (a parameter's name stays out)
    const props: Record<string, number> = {};
    for (const line of (m[3] ?? "").split("\n").map(stripComment))
      for (const [, k, v] of line.matchAll(
        /\b(zoom|xzoom|yzoom|xalign|yalign|xpos|ypos|xanchor|yanchor|xoffset|yoffset)\s+(-?\d+(?:\.\d+)?)\b/g,
      ))
        props[k] = +v;
    positions.push({
      name: m[1],
      ...(Object.keys(params).length && { params }),
      ...(Object.keys(props).length && { props }),
    });
  }
  return {
    transitions: [...defined, ...BUILTIN_TRANSITIONS.filter((t) => !defined.includes(t))],
    transitionDefs,
    positions,
  };
}

const parseLabels = (rpy: string) =>
  [...rpy.matchAll(/^\s*label (\w+)\s*(?:\(.*\))?:/gm)]
    .map((m) => m[1])
    .filter((l) => !l.startsWith("_"));

/** `tag_outfit_expression[_pose]`: `_` only separates the fields, words inside a field are joined with `-`
 *  (`rin_casual_confused-blush_arms-crossed`). A sprite always has an expression (`neutral` when it has none), so a
 *  pose can never be read as one. Names that break this are still listed (the old way: 3rd part = expression, the
 *  rest = pose), with a problem to fix in the file name. */
function parseSpriteName(stemName: string): {
  tag?: string;
  outfit: string;
  look: string;
  problem?: string;
} {
  const parts = stemName.toLowerCase().split("_");
  const [tag = "", outfit = "", ...rest] = parts;
  if (parts.some((p) => !p))
    return {
      outfit,
      look: "",
      problem: "has an empty part (a doubled or stray _). Fields are separated by one _.",
    };
  if (parts.length < 3)
    return {
      tag,
      outfit,
      look: "",
      problem: "has no expression. Name it tag_outfit_expression, with neutral when there's none.",
    };
  const problem =
    parts.length > 4
      ? `has ${parts.length} parts. Use tag_outfit_expression_pose and join the words of one field with - (${tag}_${outfit}_${rest[0]}_${rest.slice(1).join("-")}).`
      : undefined;
  return { tag, outfit, look: rest.join(" "), problem };
}

/** Media file names (paths relative to assets/) → sprites, backgrounds, music, and the file of each image name. */
function parseMedia(files: string[]) {
  const image = files.filter(
    (f) => f.startsWith("images/") && isImage(f) && !stem(f).includes("."),
  );
  const sprites: Manifest["sprites"] = {};
  const spriteProblems: Manifest["spriteProblems"] = [];
  const seen = new Set<string>();
  for (const f of image.filter((f) => f.split("/").includes("char")).sort()) {
    const parsed = parseSpriteName(stem(f));
    if (parsed.problem) spriteProblems.push({ file: f, message: parsed.problem });
    if (!parsed.tag || !parsed.look) continue;
    const key = `${parsed.tag} ${parsed.outfit} ${parsed.look}`;
    if (seen.has(key)) continue;
    seen.add(key);
    ((sprites[parsed.tag] ??= {})[parsed.outfit] ??= []).push(parsed.look);
  }
  const backgrounds = [
    ...new Set([
      "black",
      ...image.filter((f) => !f.split("/").includes("char")).map((f) => stem(f).toLowerCase()),
    ]),
  ].sort();
  // the name Ren'Py gives each image: sprites with spaces ("rin casual happy"), backgrounds as the file is named
  const imageFiles: Record<string, string> = {};
  for (const f of image) {
    const n = stem(f).toLowerCase();
    imageFiles[f.split("/").includes("char") ? n.replaceAll("_", " ") : n] ??= f;
  }
  const audio = files.filter((f) => f.startsWith("audio/") && AUDIO_EXT.has(extOf(f)));
  const unused = (f: string) => f.split("/").includes("not_used");
  const music = [...new Set(audio.filter((f) => !unused(f)).map((f) => stem(f)))].sort();
  const musicUnused = [...new Set(audio.filter(unused).map((f) => stem(f)))]
    .filter((n) => !music.includes(n))
    .sort();
  const audioFiles: Record<string, string> = {};
  for (const f of [...audio.filter((f) => !unused(f)), ...audio.filter(unused)])
    audioFiles[stem(f)] ??= f;
  return { sprites, spriteProblems, backgrounds, music, musicUnused, audioFiles, imageFiles };
}

/** Everything the tools want to know about the game; null if the vault has no game (no core/characters.rpy). */
export async function readGame(): Promise<Manifest | null> {
  const [
    charactersRpy,
    sayRpy,
    transitionsRpy,
    chatsRpy,
    guiRpy,
    optionsRpy,
    baseStyles,
    phoneRpy,
    media,
    code,
  ] = await Promise.all([
    gameText("core/characters.rpy"),
    gameText("core/gui/say.rpy"),
    gameText("core/transitions.rpy"),
    gameText("features/phone/content/chats/chats.rpy"),
    gameText("gui.rpy"),
    gameText("options.rpy"),
    gameText("core/gui/base_styles.rpy"),
    gameText("features/phone/10_config.rpy"),
    walk(ASSETS),
    walk(GAME_DIR, SKIP_CODE).then((fs) => fs.filter((f) => f.endsWith(".rpy"))),
  ]);
  if (!charactersRpy) return null;
  const labels = new Set((await Promise.all(code.map(gameText))).flatMap(parseLabels));
  const characters = parseCharacters(charactersRpy, sayRpy);
  await loadPatterns(characters, media, isImage);
  return {
    version: MANIFEST_VERSION,
    characters,
    media: media.length > 0,
    ...parseMedia(media),
    ...parseTransitions(transitionsRpy),
    labels: [...labels].sort(),
    chats: chatsRpy ? parseChats(chatsRpy) : null,
    photos: parsePhotos(media),
    layout: parseLayout({
      gui: guiRpy,
      say: sayRpy,
      options: optionsRpy,
      phone: phoneRpy,
      baseStyles,
    }),
  };
}

/** `phone_group("sakari", "SaKaRi", ["satoru", "kaishi", "rin"])` */
function parseChats(rpy: string): ChatGroup[] {
  return [
    ...stripLines(rpy).matchAll(/phone_group\(\s*"(\w+)"\s*,\s*"([^"]*)"\s*,\s*\[([^\]]*)\]/g),
  ].map((m) => ({
    id: m[1],
    title: m[2],
    members: [...m[3].matchAll(/"(\w+)"|(\w+)/g)].map((x) => x[1] ?? x[2]),
  }));
}
const stripLines = (rpy: string) => rpy.split("\n").map(stripComment).join("\n");

/** The phone's photos: every image in assets/features/photos, by its name (file name without extension). */
function parsePhotos(files: string[]) {
  const out: Record<string, string> = {};
  for (const f of files) if (f.startsWith("features/photos/") && isImage(f)) out[stem(f)] ??= f;
  return out;
}

// ---------------------------------------------------------------- new characters

/** Where characters made in the tools go: the nameless speakers at the end of characters.rpy, grey and never POV. */
const NEW_SECTION = "Namenlose / noch unbekannte Sprecher";
const NEW_COLOR = "#b8a99a";
/** Names Ren'Py (or Python) already uses for something else. */
const RESERVED = new Set([
  "narrator",
  "extend",
  "centered",
  "vcentered",
  "nvl",
  "adv",
  "name_only",
  "config",
  "gui",
  "style",
  "store",
  "renpy",
  "persistent",
  "_",
  "and",
  "as",
  "if",
  "in",
  "is",
  "not",
  "or",
  "for",
  "from",
  "import",
  "pass",
  "return",
  "while",
  "with",
  "def",
  "del",
  "class",
  "global",
  "lambda",
  "try",
  "yield",
  "None",
  "True",
  "False",
]);

/** The variable for a speaker's name, like the hand-written ones: "Kecker Schüler" → kecker_schueler. */
function characterVar(name: string) {
  const id = asciiIdent(name);
  return !id ? "sprecher" : /^\d/.test(id) ? `sprecher_${id}` : id;
}

/** A free variable for a new speaker (never one taken, even commented out, nor a reserved word). */
function freeVar(rpy: string, name: string) {
  const taken = new Set([...rpy.matchAll(/^\s*#?\s*define\s+(\w+)/gm)].map((m) => m[1]));
  const base = characterVar(name);
  let id = base;
  for (let k = 2; taken.has(id) || RESERVED.has(id); k++) id = `${base}_${k}`;
  return id;
}

/** The last define in the new speakers' section (-1: there's no such section yet). */
function lastNewDefine(lines: string[]) {
  const head = lines.findIndex((l) => l.startsWith("#") && l.includes(NEW_SECTION.split(" ")[0]));
  let after = -1;
  if (head < 0) return after;
  for (let i = head + 1; i < lines.length; i++) {
    if (/^#\s*(?!define)\S/.test(lines[i]) && lines[i - 1].trim() === "") break; // the next section
    if (/^define\s/.test(lines[i])) after = i;
  }
  return after;
}

/** The define line, lined up with the define above it (`prev`), as the file does. */
function defineLine(id: string, name: string, prev: string) {
  const eq = prev.indexOf(" = Character(");
  const arg = prev.indexOf("color=");
  const quoted = `"${name.trim().replaceAll("\\", "\\\\").replaceAll('"', '\\"')}",`;
  let def = `define ${id}`;
  if (eq > def.length) def = def.padEnd(eq);
  def += " = Character(";
  const named =
    arg > def.length + quoted.length ? `${def}${quoted}`.padEnd(arg) : `${def}${quoted} `;
  return `${named}color="${NEW_COLOR}")`;
}

/** characters.rpy with a new nameless speaker defined (after the last one), and its variable (free, never taken). */
function withCharacter(rpy: string, name: string): { text: string; id: string } {
  const lines = rpy.split("\n");
  const id = freeVar(rpy, name);
  const after = lastNewDefine(lines);
  const def = defineLine(id, name, after >= 0 ? lines[after] : "");
  if (after >= 0) lines.splice(after + 1, 0, def);
  else {
    while (lines.length && lines[lines.length - 1].trim() === "") lines.pop();
    lines.push("", `# ${NEW_SECTION}`, def, "");
  }
  return { text: lines.join("\n"), id };
}

/** Define a new nameless speaker in the game; returns its variable. */
export async function addCharacter(name: string) {
  const path = joinPath(GAME_DIR, "core/characters.rpy");
  const rpy = await readText(path);
  if (rpy === null) throw new Error("The game has no core/characters.rpy.");
  const { text, id } = withCharacter(unixLines(rpy), name);
  await writeText(path, text);
  return id;
}
