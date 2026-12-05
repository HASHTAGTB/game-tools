import { folderFs, type FolderFs } from "./fs"; // first: it gives isomorphic-git the Buffer it needs
import git, { type PromiseFsClient } from "isomorphic-git";
import http from "isomorphic-git/http/web";
import ignore, { type Ignore } from "ignore";
import { GIT_PROXY } from "../env";
import { author, branchHead, gitRemote, REPO, type Remote } from "../githubApi";
import { useSaveStatus, type SaveEngine, type SaveResult, type Versions } from "../saveEngine";
import { limiter } from "../toolState";
import { folderRoot, onTouched, type DirHandle } from "../workspace";
import { entryFor, parseIndex, serializeIndex, statMatches, type IndexEntry } from "./gitIndex";
import { basic, lfsGet, lfsPut } from "./lfs";
import { blobSha, isText, parsePointer, pointerFor, type LfsObject } from "./objects";

/** A picked folder that is a clone of the game repo, pulled and pushed from the browser (the "This computer + GitHub"
 *  mode). Git runs in the page (isomorphic-git) on the folder's real `.git`, so git on the command line and GitHub
 *  Desktop keep working on the same folder; transport goes through the proxy (env.ts GIT_PROXY).
 *
 *  It works like the GitHub-only mode, so the sidebar is the same: the tools write to the folder as usual, and every
 *  file that differs from the last commit is an *unsaved change*. Save (Ctrl+S) gets GitHub's newest commit first, then
 *  commits the changes on top of it and pushes: history stays a straight line. Get updates only does the first part.
 *  Where GitHub changed a file that has unsaved changes here too, both stop and name it, to be merged in the Changes
 *  view (`conflictVersions`, `settle`, `keepMine`, `takeTheirs`), then tried again.
 *
 *  What git-lfs does is done here too (lfs.ts): media under the .gitattributes LFS patterns is committed as pointers
 *  and uploaded before pushing, and pulled pointers are replaced by the real files. With core.autocrlf (Git for
 *  Windows' default), text files are committed with LF line ends unless the committed version has CRLF. */

type TreeEntry = { mode: string; path: string; oid: string; type: "blob" | "tree" | "commit" };
type Blob = { oid: string; mode: string };
type Flat = Map<string, Blob>;

/** A file that differs from the last commit: what it would be committed as (null: deleted). */
type Work = { oid: string; mode: string; file: File; lfs?: LfsObject } | null;

type Ctx = {
  root: DirHandle;
  f: FolderFs;
  fs: PromiseFsClient;
  cache: object;
  isLfs: (path: string) => boolean;
  /** core.autocrlf on: text is committed with LF line ends (git turns CRLF into LF on adding). */
  autocrlf: boolean;
  /** The .gitignore rules found, by folder ("" = root). */
  rules: Map<string, Ignore>;
};

type Status = { head: string; tree: Flat; changes: Map<string, Work> };

const DIR = "/";
const BRANCH = `refs/heads/${REPO.branch}`;
const ORIGIN = `refs/remotes/origin/${REPO.branch}`;
const readLimit = limiter(24);

// ---------------------------------------------------------------- the folder

let ctx: Ctx | null = null;

async function context(): Promise<Ctx> {
  const root = await folderRoot();
  if (ctx?.root === root) return ctx;
  const f = folderFs(root);
  const fs = f.fs as unknown as PromiseFsClient;
  // the folder's own setting if it has one; else git's default where the folder is: on for Git for Windows
  const crlf = String(
    (await git.getConfig({ fs, dir: DIR, path: "core.autocrlf" }).catch(() => {})) ?? "",
  );
  const autocrlf = crlf
    ? crlf === "true" || crlf === "input"
    : /Windows/i.test(navigator.userAgent);
  ctx = { root, f, fs, cache: {}, isLfs: await lfsMatcher(f), autocrlf, rules: new Map() };
  current = null;
  return ctx;
}

/** One sync step at a time (they all write the index). */
let queue: Promise<unknown> = Promise.resolve();
function exclusive<T>(fn: () => Promise<T>): Promise<T> {
  const p = queue.then(fn);
  queue = p.catch(() => {});
  return p;
}

const auth = (r: Remote) => () => ({ username: "x-access-token", password: r.token });
/** The token on the first request too: isomorphic-git otherwise asks without it and waits for GitHub's 401. */
const authHeaders = (r: Remote) => ({ Authorization: basic(r.token) });

async function headOf(c: Ctx): Promise<string> {
  const branch = await git.currentBranch({ fs: c.fs, dir: DIR });
  if (branch !== REPO.branch) {
    throw new Error(
      branch
        ? `The folder is on the branch “${branch}”. Switch it to ${REPO.branch} (git switch ${REPO.branch}) to sync here.`
        : `The folder isn't on a branch. Switch it to ${REPO.branch} (git switch ${REPO.branch}) to sync here.`,
    );
  }
  return git.resolveRef({ fs: c.fs, dir: DIR, ref: BRANCH });
}

const refOr = (c: Ctx, ref: string) =>
  git.resolveRef({ fs: c.fs, dir: DIR, ref }).catch(() => null);

/** Which paths are LFS files: the `filter=lfs` lines of the folder's .gitattributes. */
async function lfsMatcher(f: FolderFs): Promise<(path: string) => boolean> {
  const text = (await (await f.file(".gitattributes"))?.text()) ?? "";
  const patterns = text
    .split(/\r?\n/)
    .map((l) => l.trim())
    .filter((l) => l && !l.startsWith("#"))
    .map((l) => l.split(/\s+/))
    .filter(([, ...attrs]) => attrs.includes("filter=lfs"))
    .map(([p]) => p);
  if (!patterns.length) return () => false;
  const ig = ignore().add(patterns);
  return (path) => ig.ignores(path);
}

// ---------------------------------------------------------------- trees

/** Tree objects never change: keep what was read. */
const trees = new Map<string, TreeEntry[]>();
const flats = new Map<string, Flat>();

async function treeEntries(c: Ctx, oid: string): Promise<TreeEntry[]> {
  let t = trees.get(oid);
  if (!t) {
    t = (await git.readTree({ fs: c.fs, dir: DIR, oid, cache: c.cache })).tree;
    trees.set(oid, t);
  }
  return t;
}

const treeOf = async (c: Ctx, commit: string) =>
  (await git.readCommit({ fs: c.fs, dir: DIR, oid: commit, cache: c.cache })).commit.tree;

/** Every file of a commit, by path. */
async function flatTree(c: Ctx, commit: string): Promise<Flat> {
  const hit = flats.get(commit);
  if (hit) return hit;
  const out: Flat = new Map();
  const walk = async (oid: string, prefix: string): Promise<void> => {
    await Promise.all(
      (await treeEntries(c, oid)).map(async (e) => {
        if (e.type === "tree") await walk(e.oid, `${prefix}${e.path}/`);
        else if (e.type === "blob") out.set(prefix + e.path, { oid: e.oid, mode: e.mode });
      }),
    );
  };
  await walk(await treeOf(c, commit), "");
  if (flats.size > 4) flats.delete(flats.keys().next().value!);
  flats.set(commit, out);
  return out;
}

/** The tree `base` with `changes` (path → blob, null: gone) applied; null if nothing is left. Only folders with
 *  changes are written again. */
async function buildTree(
  c: Ctx,
  base: string | null,
  changes: Map<string, Blob | null>,
): Promise<string | null> {
  const map = new Map((base ? await treeEntries(c, base) : []).map((e) => [e.path, e]));
  for (const [name, ch] of applyHere(map, changes)) {
    const e = map.get(name);
    const oid = await buildTree(c, e?.type === "tree" ? e.oid : null, ch);
    if (oid) map.set(name, { mode: "040000", path: name, oid, type: "tree" });
    else map.delete(name);
  }
  if (!map.size) return null;
  return git.writeTree({ fs: c.fs, dir: DIR, tree: [...map.values()] });
}

/** Apply the changes to files right in this folder to its entries; the others come back by subfolder (their paths
 *  inside it). */
function applyHere(map: Map<string, TreeEntry>, changes: Map<string, Blob | null>) {
  const sub = new Map<string, Map<string, Blob | null>>();
  for (const [p, v] of changes) {
    const i = p.indexOf("/");
    if (i >= 0) {
      const name = p.slice(0, i);
      if (!sub.has(name)) sub.set(name, new Map());
      sub.get(name)!.set(p.slice(i + 1), v);
    } else if (v) map.set(p, { mode: v.mode, path: p, oid: v.oid, type: "blob" });
    else map.delete(p);
  }
  return sub;
}

const blobBytes = async (c: Ctx, oid: string) =>
  (await git.readBlob({ fs: c.fs, dir: DIR, oid, cache: c.cache })).blob;

// ---------------------------------------------------------------- the index

async function readIndex(c: Ctx) {
  const bytes = await c.f.bytes(".git/index");
  return { bytes, entries: parseIndex(bytes) };
}

async function writeIndex(c: Ctx, entries: Iterable<IndexEntry>) {
  await c.f.put(".git/index", await serializeIndex([...entries]));
}

const byPath = (entries: IndexEntry[]) =>
  new Map(entries.filter((e) => e.stage === 0).map((e) => [e.path, e]));
const modeNum = (mode: string) => parseInt(mode, 8);

// ---------------------------------------------------------------- the working folder

const looksBinary = (b: Uint8Array) => b.subarray(0, 8000).includes(0);
function withoutCR(b: Uint8Array) {
  const out = new Uint8Array(b.length);
  let n = 0;
  for (let i = 0; i < b.length; i++) if (!(b[i] === 13 && b[i + 1] === 10)) out[n++] = b[i];
  return out.subarray(0, n);
}

/** A file as it would be committed: LFS files as their pointer; with core.autocrlf, text with LF line ends unless the
 *  committed version (`was`) has CRLF (as git does). */
async function asCommitted(
  c: Ctx,
  path: string,
  bytes: Uint8Array,
  was?: Blob,
): Promise<{ oid: string; content: Uint8Array; lfs?: LfsObject }> {
  if (c.isLfs(path) && !parsePointer(bytes)) {
    const { obj, pointer } = await pointerFor(bytes);
    return { oid: await blobSha(pointer), content: pointer, lfs: obj };
  }
  const raw = await blobSha(bytes);
  if (!c.autocrlf || raw === was?.oid || looksBinary(bytes) || !bytes.includes(13))
    return { oid: raw, content: bytes };
  const lf = withoutCR(bytes);
  const lfOid = await blobSha(lf);
  if (lfOid === was?.oid) return { oid: lfOid, content: lf };
  // changed: keep CRLF only if the committed version has it
  const keep =
    was && !looksBinary(await blobBytes(c, was.oid)) && (await blobBytes(c, was.oid)).includes(13);
  return keep ? { oid: raw, content: bytes } : { oid: lfOid, content: lf };
}

/** What a file came to last time it was looked at, while its size and change time stay the same. */
const seen = new Map<
  string,
  { size: number; mtime: number; was: string | undefined; work: Work }
>();

/** How `file` at `path` differs from the commit's version `was`; undefined if it doesn't. */
async function check(
  c: Ctx,
  path: string,
  file: File | null,
  was: Blob | undefined,
  idx: IndexEntry | undefined,
): Promise<Work | undefined> {
  if (!file) return was ? null : undefined;
  if (was && idx && idx.oid === was.oid && statMatches(idx, file)) return undefined;
  const s = seen.get(path);
  if (s && s.size === file.size && s.mtime === file.lastModified && s.was === was?.oid)
    return s.work ?? undefined;
  const r = await asCommitted(c, path, new Uint8Array(await file.arrayBuffer()), was);
  const work: Work | undefined =
    r.oid === was?.oid ? undefined : { oid: r.oid, mode: was?.mode ?? "100644", file, lfs: r.lfs };
  seen.set(path, { size: file.size, mtime: file.lastModified, was: was?.oid, work: work ?? null });
  return work;
}

/** Files people's own git setup usually ignores (a global ignore file the browser can't see): never committed from
 *  here either. */
const PERSONAL = [".DS_Store", "Thumbs.db", "desktop.ini", "**/.claude/settings.local.json"].join(
  "\n",
);

async function loadRules(c: Ctx, dir: string) {
  const name = dir ? `${dir}/.gitignore` : ".gitignore";
  const text = [
    dir ? "" : PERSONAL,
    dir ? "" : ((await (await c.f.file(".git/info/exclude"))?.text()) ?? ""),
    (await (await c.f.file(name))?.text()) ?? "",
  ].join("\n");
  if (text.trim()) c.rules.set(dir, ignore().add(text));
  else c.rules.delete(dir);
}

/** Whether git ignores `path` (a folder: end it with "/"), by the .gitignore files read so far. Deeper files win. */
function ignored(c: Ctx, path: string) {
  let out = false;
  const parts = path.split("/");
  for (let i = 0; i < parts.length; i++) {
    const dir = parts.slice(0, i).join("/");
    const ig = c.rules.get(dir);
    if (!ig) continue;
    const t = ig.test(path.slice(dir ? dir.length + 1 : 0));
    if (t.ignored) out = true;
    else if (t.unignored) out = false;
  }
  return out;
}

/** The files in the working folder under `dir` that git would look at (not ignored, or tracked anyway). */
async function walkWork(
  c: Ctx,
  dir: string,
  tracked: Set<string>,
  trackedDirs: Set<string>,
  out = new Map<string, File>(),
) {
  const entries = await c.f.entries(dir);
  if (entries.some((e) => e.name === ".gitignore" && e.kind === "file")) await loadRules(c, dir);
  await Promise.all(
    entries.map(async (e) => {
      const p = dir ? `${dir}/${e.name}` : e.name;
      if (e.kind === "directory") {
        if (e.name === ".git") return;
        if (ignored(c, `${p}/`) && !trackedDirs.has(p)) return;
        return walkWork(c, p, tracked, trackedDirs, out);
      }
      if (!tracked.has(p) && ignored(c, p)) return;
      const file = await readLimit(() => c.f.file(p));
      if (file) out.set(p, file);
    }),
  );
  return out;
}

const dirsOf = (paths: Iterable<string>) => {
  const out = new Set<string>();
  for (const p of paths)
    for (let i = p.indexOf("/"); i >= 0; i = p.indexOf("/", i + 1)) out.add(p.slice(0, i));
  return out;
};

let current: Status | null = null;

/** Look at the whole folder: what differs from the last commit. Notes the size and change time of files whose
 *  content turned out unchanged, so the next look (and git's) needn't read them. */
async function scan(c: Ctx): Promise<Status> {
  const head = await headOf(c);
  const [tree, { entries }] = await Promise.all([flatTree(c, head), readIndex(c)]);
  const idx = byPath(entries);
  const tracked = new Set([...tree.keys(), ...idx.keys()]);
  if (!c.rules.size) await loadRules(c, "");
  const files = await walkWork(c, "", tracked, dirsOf(tracked));
  const changes = new Map<string, Work>();
  let refreshed = false;
  await Promise.all(
    [...new Set([...tree.keys(), ...files.keys()])].map(async (p) => {
      const was = tree.get(p),
        file = files.get(p) ?? null;
      const w = await check(c, p, file, was, idx.get(p));
      if (w !== undefined) {
        changes.set(p, w);
        return;
      }
      // unchanged, but the index didn't know: note the file's time, as `git status` does
      const e = idx.get(p);
      if (file && was && (!e || e.oid !== was.oid || !statMatches(e, file))) {
        idx.set(p, {
          ...entryFor(p, was.oid, modeNum(was.mode), file),
          flags: e?.flags ?? 0,
          extFlags: e?.extFlags ?? 0,
        });
        refreshed = true;
      }
    }),
  );
  if (refreshed) await writeIndex(c, [...idx.values(), ...entries.filter((e) => e.stage !== 0)]);
  current = { head, tree, changes };
  return current;
}

/** Look again at just these paths (files or folders), after the tools wrote them. */
async function rescan(c: Ctx, paths: string[]) {
  if (!current) return scan(c);
  if ((await headOf(c)) !== current.head) return scan(c); // committed or pulled with git meanwhile
  const { tree, changes } = current;
  const idx = byPath((await readIndex(c)).entries);
  for (const path of paths) await rescanPath(c, path, tree, changes, idx);
  return current;
}

/** The changes under one path (a file or a folder) looked at again. */
async function rescanPath(
  c: Ctx,
  path: string,
  tree: Status["tree"],
  changes: Status["changes"],
  idx: Map<string, IndexEntry>,
) {
  const under = (p: string) => p === path || p.startsWith(`${path}/`);
  for (const p of changes.keys()) if (under(p)) changes.delete(p);
  const files = await filesAt(c, path, tree);
  const candidates = new Set([...[...tree.keys()].filter(under), ...files.keys()]);
  for (const p of candidates) {
    if (!tree.has(p) && ignored(c, p)) continue;
    const w = await check(c, p, files.get(p) ?? null, tree.get(p), idx.get(p));
    if (w !== undefined) changes.set(p, w);
  }
}

/** The files in the folder at `path`: it, if it's a file, else everything under it (none if it's gone). */
async function filesAt(c: Ctx, path: string, tree: Status["tree"]) {
  const file = await c.f.file(path);
  if (file) return new Map([[path, file]]);
  return walkWork(c, path, new Set(tree.keys()), dirsOf(tree.keys())).catch(
    () => new Map<string, File>(),
  );
}

async function publish(c: Ctx, st: Status) {
  const origin = await refOr(c, ORIGIN);
  const unpushed =
    !!origin &&
    origin !== st.head &&
    (await git
      .isDescendent({ fs: c.fs, dir: DIR, oid: st.head, ancestor: origin, cache: c.cache })
      .catch(() => false));
  useSaveStatus.setState({ paths: [...st.changes.keys()].sort(), unpushed, problem: null });
}

const fail = (e: unknown) =>
  useSaveStatus.setState({ problem: e instanceof Error ? e.message : String(e) });

/** Look at the whole folder again (on opening, on coming back to the tab). */
const refresh = () =>
  exclusive(async () => {
    const c = await context();
    await publish(c, await scan(c));
  }).catch(fail);

// ---------------------------------------------------------------- watching

let started = false;
let pendingTouch = new Set<string>();
let touchTimer: ReturnType<typeof setTimeout> | undefined;

/** Keep the sidebar's list current: on the tools' writes, on coming back to the tab, and GitHub's branch every
 *  minute (for "Get updates"). */
function start() {
  if (started) return;
  started = true;
  onTouched((paths) => {
    paths.forEach((p) => pendingTouch.add(p));
    clearTimeout(touchTimer);
    touchTimer = setTimeout(() => {
      const paths = [...pendingTouch];
      pendingTouch = new Set();
      void exclusive(async () => {
        const c = await context();
        await publish(c, await rescan(c, paths));
      }).catch(fail);
    }, 300);
  });
  const look = () => {
    void refresh();
    void checkBehind();
  };
  window.addEventListener("focus", look);
  setInterval(() => {
    if (document.visibilityState === "visible") void checkBehind();
  }, 60_000);
  look();
}

/** Whether GitHub's branch has commits this folder doesn't. */
async function checkBehind() {
  try {
    const c = await context();
    const [r, head] = await Promise.all([branchHead(), headOf(c)]);
    const known =
      r === head ||
      (await git
        .isDescendent({ fs: c.fs, dir: DIR, oid: head, ancestor: r, cache: c.cache })
        .catch(() => false));
    useSaveStatus.setState({ behind: !known });
  } catch {
    /* offline: keep the last answer */
  }
}

// ---------------------------------------------------------------- getting GitHub's commits

async function fetchRemote(c: Ctx, r: Remote): Promise<string> {
  const res = await git.fetch({
    fs: c.fs,
    http,
    dir: DIR,
    cache: c.cache,
    url: r.url,
    remote: "origin",
    ref: REPO.branch,
    singleBranch: true,
    tags: false,
    corsProxy: GIT_PROXY,
    onAuth: auth(r),
    headers: authHeaders(r),
  });
  if (!res.fetchHead) throw new Error(`GitHub has no branch ${REPO.branch}.`);
  return res.fetchHead;
}

/** GitHub's version a pull or save stopped at (its files are what “Theirs” shows), until it goes through. */
let theirs: { commit: string; tree: Flat } | null = null;
/** Conflicted files settled in the Changes view: path → the blob of GitHub's version they were settled against. */
const settled = new Map<string, string | null>();

/** Where GitHub moved on: the commit to bring the folder to. GitHub's own if it only added commits (the usual case),
 *  else a merge commit, when the folder has commits of its own (made with git) that GitHub hasn't. */
/** What GitHub changed (`tr`) since the base (`tb`) that the folder (`th`) didn't, and the files both changed. */
function threeWay(tb: Flat, th: Flat, tr: Flat) {
  const changes = new Map<string, Blob | null>();
  const clashes: string[] = [];
  for (const p of new Set([...th.keys(), ...tr.keys()])) {
    const b = tb.get(p)?.oid,
      h = th.get(p)?.oid,
      t = tr.get(p)?.oid;
    if (h === t || t === b) continue;
    if (h === b) changes.set(p, tr.get(p) ?? null);
    else clashes.push(p);
  }
  return { changes, clashes };
}

function clashMessage(clashes: string[]) {
  const some = clashes.slice(0, 3).join(", ") + (clashes.length > 3 ? ", …" : "");
  return `The folder has commits that aren't on GitHub, and they change the same files GitHub changed (${some}). Merge them with git (git pull), then sync here again.`;
}

async function target(c: Ctx, head: string, r: string): Promise<string | null> {
  const opts = { fs: c.fs, dir: DIR, cache: c.cache };
  if (r === head || (await git.isDescendent({ ...opts, oid: head, ancestor: r }))) return null;
  if (await git.isDescendent({ ...opts, oid: r, ancestor: head })) return r;
  const [base] = (await git.findMergeBase({ ...opts, oids: [head, r] })) as string[];
  const [tb, th, tr] = await Promise.all([
    base ? flatTree(c, base) : (new Map() as Flat),
    flatTree(c, head),
    flatTree(c, r),
  ]);
  const { changes, clashes } = threeWay(tb, th, tr);
  if (clashes.length) throw new Error(clashMessage(clashes));
  const tree =
    (await buildTree(c, await treeOf(c, head), changes)) ??
    (await git.writeTree({ fs: c.fs, dir: DIR, tree: [] }));
  return writeCommit(c, tree, [head, r], `Merge GitHub's ${REPO.branch} into this folder's`);
}

async function writeCommit(c: Ctx, tree: string, parents: string[], message: string) {
  const who = await author();
  const when = {
    timestamp: Math.floor(Date.now() / 1000),
    timezoneOffset: new Date().getTimezoneOffset(),
  };
  return git.writeCommit({
    fs: c.fs,
    dir: DIR,
    commit: {
      message: message.endsWith("\n") ? message : `${message}\n`,
      tree,
      parent: parents,
      author: { ...who, ...when },
      committer: { ...who, ...when },
    },
  });
}

/** The files GitHub changed: to write (no unsaved changes here), to keep as they are (the same change, or settled
 *  against this version), and conflicts. */
function sortIncoming(st: Status, next: Flat, diff: string[]) {
  const writes: string[] = [],
    kept: string[] = [],
    conflicts: string[] = [];
  for (const p of diff) {
    if (!st.changes.has(p)) {
      writes.push(p);
      continue;
    }
    const mine = st.changes.get(p)?.oid ?? null,
      theirs_ = next.get(p)?.oid ?? null;
    if (mine === theirs_ || (settled.has(p) && settled.get(p) === theirs_)) kept.push(p);
    else conflicts.push(p);
  }
  return { writes, kept, conflicts };
}

/** The index entry for `p` as it is in `next` (gone there: none); `written`: the folder has that version too. */
async function indexAs(
  c: Ctx,
  idx: Map<string, IndexEntry>,
  next: Flat,
  p: string,
  written: boolean,
) {
  const b = next.get(p);
  if (!b) return void idx.delete(p);
  idx.set(p, entryFor(p, b.oid, modeNum(b.mode), written ? await c.f.file(p) : null));
}

/** Bring the folder from the last commit to `to`, keeping its unsaved changes. Stops (changing nothing) on files
 *  GitHub changed that have unsaved changes here too, unless they were settled against this very version. */
async function integrate(c: Ctx, st: Status, to: string, r: Remote): Promise<SaveResult> {
  const next = await flatTree(c, to);
  const diff = [...new Set([...st.tree.keys(), ...next.keys()])].filter(
    (p) => st.tree.get(p)?.oid !== next.get(p)?.oid,
  );
  const { writes, kept, conflicts } = sortIncoming(st, next, diff);
  if (conflicts.length) {
    theirs = { commit: to, tree: next };
    return { ok: false, conflicts: conflicts.sort() };
  }
  await writeFiles(c, next, writes, r);
  const idx = byPath((await readIndex(c)).entries);
  for (const p of writes) await indexAs(c, idx, next, p, true);
  // unsaved changes stay unsaved: the index has GitHub's version, the folder this one's
  for (const p of kept) await indexAs(c, idx, next, p, false);
  await writeIndex(c, idx.values());
  await git.writeRef({ fs: c.fs, dir: DIR, ref: BRANCH, value: to, force: true });
  theirs = null;
  settled.clear();
  return { ok: true, files: writes.length, sha: to };
}

/** Write these paths of `tree` into the folder (deleting those it hasn't); LFS pointers become their real files. */
async function writeFiles(c: Ctx, tree: Flat, paths: string[], r: Remote) {
  const pointers = new Map<string, LfsObject>();
  const contents = new Map<string, Uint8Array>();
  await Promise.all(
    paths.map((p) =>
      readLimit(async () => {
        const b = tree.get(p);
        if (!b) return;
        const bytes = await blobBytes(c, b.oid);
        const ptr = c.isLfs(p) ? parsePointer(bytes) : null;
        if (ptr) pointers.set(p, ptr);
        else contents.set(p, bytes);
      }),
    ),
  );
  const media = pointers.size
    ? await lfsGet(c.f, r, [...new Map([...pointers.values()].map((o) => [o.oid, o])).values()])
    : new Map();
  for (const p of paths) {
    const ptr = pointers.get(p);
    if (ptr) await c.f.put(p, media.get(ptr.oid));
    else if (contents.has(p)) await c.f.put(p, contents.get(p)!);
    else await c.f.remove(p);
    seen.delete(p);
  }
}

/** Get GitHub's newest commits into the folder. Unsaved changes stay; files changed on both sides stop it. */
const pull = () =>
  exclusive(async (): Promise<SaveResult> => {
    const c = await context();
    const r = await gitRemote();
    const theirHead = await fetchRemote(c, r);
    const st = await scan(c);
    const to = await target(c, st.head, theirHead);
    const res = to ? await integrate(c, st, to, r) : { ok: true as const, files: 0, sha: st.head };
    await publish(c, await scan(c));
    useSaveStatus.setState({ behind: !res.ok });
    return res;
  });

// ---------------------------------------------------------------- saving

/** Commit every unsaved change on top of GitHub's newest commit and push it (uploading new media to LFS first). */
const save = (message: string) =>
  exclusive(async (): Promise<SaveResult> => {
    const c = await context();
    const r = await gitRemote();
    for (let attempt = 0; ; attempt++) {
      const res = await saveOnce(c, r, message, attempt < 2);
      if (res !== "again") return res;
    }
  });

/** One try at saving. "again": GitHub turned the push down because someone pushed just now (and `retry` allows
 *  another go): get theirs and try again. */
async function saveOnce(
  c: Ctx,
  r: Remote,
  message: string,
  retry: boolean,
): Promise<SaveResult | "again"> {
  const theirHead = await fetchRemote(c, r);
  const st = await catchUp(c, r, theirHead);
  if ("ok" in st) return st;
  const n = st.changes.size;
  if (!n && st.head === theirHead) {
    await publish(c, st);
    return { ok: true, files: 0, sha: st.head };
  }
  const before = (await readIndex(c)).bytes;
  const commit = n ? await commitChanges(c, st, message) : st.head;
  try {
    await uploadMedia(c, r, theirHead, commit);
    await pushBranch(c, r);
  } catch (e) {
    // not pushed: take the commit back, so its changes are unsaved changes again
    if (n) await undoCommit(c, st.head, before);
    if (retry && (e as { code?: string }).code === git.Errors.PushRejectedError.code)
      return "again";
    await publish(c, await scan(c));
    throw e;
  }
  await publish(c, await scan(c));
  useSaveStatus.setState({ behind: false });
  return { ok: true, files: n, sha: commit };
}

/** The folder brought up to GitHub's `theirHead` (keeping unsaved changes) and looked at again; or, with conflicts,
 *  the result that stops the save. */
async function catchUp(c: Ctx, r: Remote, theirHead: string): Promise<Status | SaveResult> {
  const st = await scan(c);
  const to = await target(c, st.head, theirHead);
  if (!to) return st;
  const res = await integrate(c, st, to, r);
  if (res.ok) return scan(c);
  await publish(c, st);
  return res;
}

const pushBranch = (c: Ctx, r: Remote) =>
  git.push({
    fs: c.fs,
    http,
    dir: DIR,
    cache: c.cache,
    url: r.url,
    remote: "origin",
    ref: REPO.branch,
    remoteRef: REPO.branch,
    corsProxy: GIT_PROXY,
    onAuth: auth(r),
    headers: authHeaders(r),
  });

/** The branch back at `head` and the index as it was (`before`). */
async function undoCommit(c: Ctx, head: string, before: Uint8Array | null) {
  await git.writeRef({ fs: c.fs, dir: DIR, ref: BRANCH, value: head, force: true });
  if (before) await c.f.put(".git/index", before);
}

async function commitChanges(c: Ctx, st: Status, message: string): Promise<string> {
  const changes = new Map<string, Blob | null>();
  const files = new Map<string, File | null>();
  for (const [p, w] of st.changes) {
    if (!w) {
      changes.set(p, null);
      files.set(p, null);
      continue;
    }
    const file = await c.f.file(p);
    if (!file) {
      changes.set(p, null);
      files.set(p, null);
      continue;
    }
    const bytes = new Uint8Array(await file.arrayBuffer());
    const r = await asCommitted(c, p, bytes, st.tree.get(p));
    const oid = await git.writeBlob({ fs: c.fs, dir: DIR, blob: r.content });
    changes.set(p, { oid, mode: w.mode });
    files.set(p, file);
  }
  const tree =
    (await buildTree(c, await treeOf(c, st.head), changes)) ??
    (await git.writeTree({ fs: c.fs, dir: DIR, tree: [] }));
  const commit = await writeCommit(c, tree, [st.head], message);
  const { entries } = await readIndex(c);
  const idx = byPath(entries);
  for (const [p, b] of changes) {
    if (b) idx.set(p, entryFor(p, b.oid, modeNum(b.mode), files.get(p) ?? null));
    else idx.delete(p);
  }
  await writeIndex(c, idx.values());
  await git.writeRef({ fs: c.fs, dir: DIR, ref: BRANCH, value: commit, force: true });
  return commit;
}

/** Upload the media the commits since GitHub's `from` point to (GitHub skips what it has). */
async function uploadMedia(c: Ctx, r: Remote, from: string, to: string) {
  if (from === to) return;
  const [a, b] = await Promise.all([flatTree(c, from), flatTree(c, to)]);
  const objects = new Map<string, LfsObject>();
  const paths = new Map<string, string>();
  for (const [p, blob] of b) {
    if (!c.isLfs(p) || a.get(p)?.oid === blob.oid) continue;
    const ptr = parsePointer(await blobBytes(c, blob.oid));
    if (!ptr) continue;
    objects.set(ptr.oid, ptr);
    paths.set(ptr.oid, p);
  }
  if (objects.size) await lfsPut(c.f, r, [...objects.values()], paths);
}

// ---------------------------------------------------------------- dropping and comparing (the Changes view)

/** Put files back as the last commit has them (all unsaved changes, or just `paths`); new files are deleted. */
const discard = (paths?: string[]) =>
  exclusive(async () => {
    const c = await context();
    const st = current ?? (await scan(c));
    const which = paths ?? [...st.changes.keys()];
    await writeFiles(c, st.tree, which, await gitRemote());
    const { entries } = await readIndex(c);
    const idx = byPath(entries);
    for (const p of which) {
      const b = st.tree.get(p);
      if (b) idx.set(p, entryFor(p, b.oid, modeNum(b.mode), await c.f.file(p)));
      else idx.delete(p);
    }
    await writeIndex(c, idx.values());
    await publish(c, await scan(c));
  });

const textOf = async (c: Ctx, path: string, oid: string | undefined) =>
  oid === undefined ? null : isText(path) ? new TextDecoder().decode(await blobBytes(c, oid)) : "";
const workText = async (c: Ctx, path: string) => {
  const f = await c.f.file(path);
  return !f ? null : isText(path) ? (await f.text()).replaceAll("\r\n", "\n") : "";
};

/** Every unsaved change: the last commit's version (`a`) and the folder's (`b`). */
const pendingVersions = () =>
  exclusive(async (): Promise<Versions[]> => {
    const c = await context();
    const st = current ?? (await scan(c));
    return Promise.all(
      [...st.changes.keys()].sort().map(async (p) => ({
        path: p,
        a: await textOf(c, p, st.tree.get(p)?.oid),
        b: await workText(c, p),
        binary: !isText(p),
      })),
    );
  });

/** For files changed on GitHub too: the last commit's version (`o`), the folder's (`a`) and GitHub's (`b`). */
const conflictVersions = (paths: string[]) =>
  exclusive(async (): Promise<Versions[]> => {
    const c = await context();
    const st = current ?? (await scan(c));
    if (!theirs) return [];
    const t = theirs.tree;
    return Promise.all(
      paths.map(async (p) => ({
        path: p,
        o: await textOf(c, p, st.tree.get(p)?.oid),
        a: await workText(c, p),
        b: await textOf(c, p, t.get(p)?.oid),
        binary: !isText(p),
      })),
    );
  });

/** Settle a conflicted file with this text (null: deleted); the next pull or save takes it as merged. */
const settle = (path: string, text: string | null) =>
  exclusive(async () => {
    const c = await context();
    if (text === null) await c.f.remove(path);
    else await c.f.put(path, text);
    seen.delete(path);
    settled.set(path, theirs?.tree.get(path)?.oid ?? null);
    await publish(c, await rescan(c, [path]));
  });

/** Conflicted files: keep the folder's version (it then replaces GitHub's on saving). */
const keepMine = (paths: string[]) =>
  // oxlint-disable-next-line typescript/require-await -- exclusive() takes an async job
  exclusive(async () => {
    for (const p of paths) settled.set(p, theirs?.tree.get(p)?.oid ?? null);
  });

/** Conflicted files: take GitHub's version. */
const takeTheirs = (paths: string[]) =>
  exclusive(async () => {
    const c = await context();
    if (!theirs) return;
    await writeFiles(c, theirs.tree, paths, await gitRemote());
    for (const p of paths) settled.set(p, theirs.tree.get(p)?.oid ?? null);
    await publish(c, await rescan(c, paths));
  });

export const folderEngine: SaveEngine = {
  savedLabel: "Last saved",
  start,
  refresh,
  save,
  pull,
  discard,
  pendingVersions,
  conflictVersions,
  settle,
  keepMine,
  takeTheirs,
};
