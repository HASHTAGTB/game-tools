/** Which files are Git LFS files, decided the way git decides it: the `filter` attribute of .gitattributes files
 *  (https://git-scm.com/docs/gitattributes). Not gitignore rules: a pattern matches the file path only (`dir/` and
 *  `dir` never match the files inside, `dir/**` does), `!pattern` lines are ignored, `-filter` and `!filter` take the
 *  attribute away again, and the last matching line wins. A .gitattributes in a subfolder matches paths inside it
 *  and comes after its parents'; `.git/info/attributes` comes after all of them. */

/** One line that says something about `filter`: its value there (null: unset or unspecified). `path`: the pattern
 *  has a slash, so it matches the path from its folder; else it matches the file's name at any depth. */
type Rule = { re: RegExp; path: boolean; filter: string | null };

/** The .gitattributes files: their path ("a/b/.gitattributes"; `INFO` for `.git/info/attributes`) → their text. */
type AttributeFiles = Map<string, string>;
export const INFO = ".git/info/attributes";

export function lfsMatcher(files: AttributeFiles): (path: string) => boolean {
  const levels: { dir: string; rules: Rule[]; info: boolean }[] = [];
  for (const [file, text] of files) {
    const rules = parseAttributes(text);
    if (!rules.length) continue;
    const info = file === INFO;
    levels.push({ dir: info ? "" : file.replace(/\/?\.gitattributes$/, ""), rules, info });
  }
  if (!levels.length) return () => false;
  levels.sort((a, b) => Number(a.info) - Number(b.info) || depth(a.dir) - depth(b.dir));
  return (path) => {
    let filter: string | null = null;
    for (const { dir, rules } of levels) {
      if (dir && !path.startsWith(`${dir}/`)) continue;
      const rel = dir ? path.slice(dir.length + 1) : path;
      const name = rel.slice(rel.lastIndexOf("/") + 1);
      for (const r of rules) if (r.re.test(r.path ? rel : name)) filter = r.filter;
    }
    return filter === "lfs";
  };
}

const depth = (dir: string) => (dir ? dir.split("/").length : 0);

/** The lines of a .gitattributes file that set, unset or unspecify `filter`. */
function parseAttributes(text: string): Rule[] {
  return text
    .split(/\r?\n/)
    .map(ruleOf)
    .filter((r) => r !== null);
}

/** One line as a rule; null if it says nothing about `filter` for files. */
function ruleOf(raw: string): Rule | null {
  const line = raw.trim();
  const split = line && !line.startsWith("#") ? splitLine(line) : null;
  if (!split) return null;
  const [pattern, attrs] = split;
  // negative patterns are refused by git; `[attr]name` defines a macro, which never sets `filter` for a path;
  // `dir/` only matches folders, and attributes are never looked up for folders
  if (!pattern || /^(!|\[attr\])/.test(pattern) || pattern.endsWith("/")) return null;
  const filter = filterOf(attrs);
  if (filter === undefined) return null;
  return { re: wildmatch(pattern.replace(/^\//, "")), path: pattern.includes("/"), filter };
}

/** What a line's attributes do to `filter`: its value, null (unset, unspecified, or set without a value: no driver
 *  of that name, so not LFS), undefined if they don't mention it. The last one wins. */
function filterOf(attrs: string[]): string | null | undefined {
  let filter: string | null | undefined;
  for (const a of attrs) {
    if (a === "-filter" || a === "!filter" || a === "filter") filter = null;
    else if (a.startsWith("filter=")) filter = a.slice(7);
  }
  return filter;
}

/** A line's pattern (unquoted, git allows a C-style quoted one) and its attributes. */
function splitLine(line: string): [string, string[]] | null {
  if (!line.startsWith('"')) {
    const [pattern, ...attrs] = line.split(/\s+/);
    return [pattern, attrs];
  }
  let pattern = "";
  let i = 1;
  for (; i < line.length && line[i] !== '"'; i++) {
    if (line[i] !== "\\") pattern += line[i];
    else {
      const n = line[++i];
      pattern += ({ n: "\n", t: "\t", '"': '"', "\\": "\\" } as Record<string, string>)[n] ?? n;
    }
  }
  if (i >= line.length) return null; // no closing quote: git skips the line
  return [
    pattern,
    line
      .slice(i + 1)
      .trim()
      .split(/\s+/)
      .filter(Boolean),
  ];
}

/** git's wildmatch with WM_PATHNAME as a RegExp: `*` and `?` stay within a folder, `**` between slashes spans
 *  folders, `[...]` is a character class (`!` or `^` negates it), `\` escapes. */
function wildmatch(pattern: string): RegExp {
  let re = "";
  for (let i = 0; i < pattern.length;) {
    const [part, next] = token(pattern, i);
    re += part;
    i = next;
  }
  return new RegExp(`^${re}$`, "s");
}

/** The pattern's piece at `i` as a RegExp piece, and where the next one starts. */
function token(p: string, i: number): [string, number] {
  const ch = p[i];
  if (ch === "*") return stars(p, i);
  if (ch === "?") return ["[^/]", i + 1];
  if (ch === "[") return charClass(p, i);
  if (ch === "\\" && i + 1 < p.length) return [escape(p[i + 1]), i + 2];
  return [escape(ch), i + 1];
}

/** `*` (within a folder) or `**` alone between slashes: "x/**" everything inside, "**\/" any folders or none. */
function stars(p: string, i: number): [string, number] {
  let j = i;
  while (p[j] === "*") j++;
  const alone = j - i === 2 && (i === 0 || p[i - 1] === "/");
  if (alone && j === p.length) return [".*", j];
  if (alone && p[j] === "/") return ["(?:.*/)?", j + 1];
  return ["[^/]*", j];
}

/** `[...]` at `i`. A `[` that isn't closed makes git's wildmatch give up: the pattern matches nothing. */
function charClass(p: string, i: number): [string, number] {
  const end = classEnd(p, i);
  if (end < 0) return ["(?!)", p.length];
  let body = p.slice(i + 1, end);
  const neg = body[0] === "!" || body[0] === "^";
  if (neg) body = body.slice(1);
  body = body.replaceAll(/\\(.)/g, "$1").replaceAll(/[\\\]^]/g, "\\$&");
  return [`(?!/)[${neg ? "^" : ""}${body}]`, end + 1];
}

/** Where the class starting at `[` (index i) ends: its `]`, -1 if it doesn't. A `]` first in it is part of it. */
function classEnd(p: string, i: number) {
  let j = i + 1;
  if (p[j] === "!" || p[j] === "^") j++;
  if (p[j] === "]") j++;
  for (; j < p.length; j++) {
    if (p[j] === "\\") j++;
    else if (p[j] === "]") return j;
  }
  return -1;
}

const escape = (ch: string) => ch.replaceAll(/[.*+?^${}()|[\]\\/]/g, "\\$&");
