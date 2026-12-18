import { folderFs } from "./fs"; // first: it gives isomorphic-git the Buffer it needs
import git, { type PromiseFsClient, type TreeEntry } from "isomorphic-git";
import { diffSeq } from "../diff/seq";
import type { Commit, FileChange, FileVersion, HistorySource } from "../history";
import { limiter } from "../toolState";
import { folderRoot, type DirHandle } from "../workspace";
import { isText } from "./objects";

/** The History popup's source for a picked folder (with or without GitHub): its own `.git`, read in the browser. */

const DIR = "/";
const readLimit = limiter(16);

type Ctx = {
  root: DirHandle;
  f: ReturnType<typeof folderFs>;
  fs: PromiseFsClient;
  cache: object;
};
let ctx: Ctx | null = null;

async function context(): Promise<Ctx> {
  const root = await folderRoot();
  if (ctx?.root !== root) {
    const f = folderFs(root);
    ctx = { root, f, fs: f.fs as unknown as PromiseFsClient, cache: {} };
  }
  return ctx;
}

const hasGit = (c: Ctx) =>
  c.f.fs.promises.stat("/.git").then(
    () => true,
    () => false,
  );

type Read = Awaited<ReturnType<typeof git.readCommit>>;

/** Commits from HEAD back in `git log`'s order: newest commit date first, each once. (isomorphic-git's own `log`
 *  lists commits twice after a merge.) Stops when `take` returns (or resolves to) false. */
async function walk(c: Ctx, take: (r: Read) => boolean | Promise<boolean>) {
  const head = await git.resolveRef({ fs: c.fs, dir: DIR, ref: "HEAD" }).catch(() => null);
  if (!head) return; // a fresh repository without commits
  const read = (oid: string) => git.readCommit({ fs: c.fs, dir: DIR, oid, cache: c.cache });
  const seen = new Set([head]);
  const queue: Read[] = [await read(head)];
  while (queue.length) {
    // the newest waiting commit; the first queued wins a tie, as in git
    let at = 0;
    for (let i = 1; i < queue.length; i++)
      if (queue[i].commit.committer.timestamp > queue[at].commit.committer.timestamp) at = i;
    const [next] = queue.splice(at, 1);
    if (!(await take(next))) return;
    const parents = next.commit.parent.filter((p) => !seen.has(p));
    for (const p of parents) seen.add(p);
    queue.push(...(await Promise.all(parents.map(read))));
  }
}

const asCommit = ({ oid, commit }: Read): Commit => ({
  oid,
  parent: commit.parent[0] ?? null,
  author: commit.author.name,
  time: commit.author.timestamp * 1000,
  message: commit.message.split("\n")[0],
});

async function commits(skip: number, limit: number): Promise<Commit[] | null> {
  const c = await context();
  if (!(await hasGit(c))) return null;
  const out: Read[] = [];
  await walk(c, (r) => out.push(r) < skip + limit);
  return out.slice(skip).map(asCommit);
}

const entries = async (c: Ctx, oid: string | null): Promise<TreeEntry[]> =>
  oid ? (await git.readTree({ fs: c.fs, dir: DIR, oid, cache: c.cache })).tree : [];

/** Blobs that differ between two trees (null: not there), by path. Folders with the same id are skipped whole. */
async function changedBlobs(c: Ctx, a: string | null, b: string | null, prefix = "") {
  const out: { path: string; a: string | null; b: string | null }[] = [];
  const [ea, eb] = await Promise.all([entries(c, a), entries(c, b)]);
  const byName = new Map<string, [TreeEntry | null, TreeEntry | null]>();
  for (const e of ea) byName.set(e.path, [e, null]);
  for (const e of eb) byName.set(e.path, [byName.get(e.path)?.[0] ?? null, e]);
  await Promise.all(
    [...byName].map(async ([name, [x, y]]) => {
      if (x?.oid === y?.oid) return;
      const path = prefix + name;
      const tree = (e: TreeEntry | null) => (e?.type === "tree" ? e.oid : null);
      const blob = (e: TreeEntry | null) => (e?.type === "blob" ? e.oid : null);
      if (tree(x) || tree(y)) out.push(...(await changedBlobs(c, tree(x), tree(y), `${path}/`)));
      if (blob(x) || blob(y)) out.push({ path, a: blob(x), b: blob(y) });
    }),
  );
  return out;
}

const lines = async (c: Ctx, oid: string | null) => {
  if (!oid) return [];
  const { blob } = await readLimit(() => git.readBlob({ fs: c.fs, dir: DIR, oid, cache: c.cache }));
  const text = new TextDecoder().decode(blob);
  if (!text) return [];
  // counted the way git counts: \r is part of the line, and a last line without a line break differs from the same
  // line with one
  const all = text.split("\n");
  if (all.at(-1) === "") all.pop();
  else all[all.length - 1] += "\n\\ no newline";
  return all;
};

async function files(commit: Commit): Promise<FileChange[]> {
  const c = await context();
  const treeOf = async (oid: string) =>
    (await git.readCommit({ fs: c.fs, dir: DIR, oid, cache: c.cache })).commit.tree;
  const [a, b] = await Promise.all([
    commit.parent ? treeOf(commit.parent) : null,
    treeOf(commit.oid),
  ]);
  const changed = await changedBlobs(c, a, b);
  return Promise.all(
    changed.map(async (f): Promise<FileChange> => {
      const status = !f.a ? "added" : !f.b ? "deleted" : "changed";
      if (!isText(f.path)) return { path: f.path, status, added: 0, removed: 0, binary: true };
      const [la, lb] = await Promise.all([lines(c, f.a), lines(c, f.b)]);
      let added = 0,
        removed = 0;
      for (const r of diffSeq(la, lb)) {
        if (r.same) continue;
        removed += r.a1 - r.a0;
        added += r.b1 - r.b0;
      }
      return { path: f.path, status, added, removed, binary: false };
    }),
  );
}

/** The blob at `path` in a tree; null: not there. */
async function blobAt(c: Ctx, tree: string, path: string): Promise<string | null> {
  let oid: string | null = tree;
  const parts = path.split("/");
  for (const [i, name] of parts.entries()) {
    const e: TreeEntry | undefined = (await entries(c, oid)).find((x) => x.path === name);
    if (!e || e.type !== (i === parts.length - 1 ? "blob" : "tree")) return null;
    oid = e.oid;
  }
  return oid;
}

/** The commits that changed one file, newest first, following it back through renames, as `git log --follow` does:
 *  the whole history (a file deleted and made again keeps what it had before), the commits that deleted it too. A
 *  commit with the file as one of its parents had it (a merge) isn't one. */
async function fileLog(path: string, onAt?: (ms: number) => void): Promise<FileVersion[]> {
  const c = await context();
  const treeOf = async (oid: string) =>
    (await git.readCommit({ fs: c.fs, dir: DIR, oid, cache: c.cache })).commit.tree;
  const out: FileVersion[] = [];
  let at = path;
  await walk(c, async (r) => {
    onAt?.(r.commit.author.timestamp * 1000);
    const here = at;
    const blob = await blobAt(c, r.commit.tree, here);
    const parents = await Promise.all(r.commit.parent.map(treeOf));
    const before = await Promise.all(parents.map((t) => blobAt(c, t, here)));
    // not there: the commit that deleted it (every parent had it), else not on this side branch or not made yet
    if (!blob) {
      if (before.length && !before.includes(null)) out.push({ commit: asCommit(r), path: here });
      return true;
    }
    if (before.includes(blob)) return true;
    out.push({ commit: asCommit(r), path: here });
    if (!parents.length || before.some(Boolean)) return true;
    // new here: renamed from a file this commit removed (followed back from now on), or made here (older commits
    // may still have had a file by this name, deleted before)
    const from = await renamedFrom(c, parents[0], r.commit.tree, blob, here);
    if (from) at = from;
    return true;
  });
  return out;
}

/** Files this alike or more count as renamed (git's default). */
const RENAMED = 0.5;
/** More removed files than this aren't compared for a rename (only the same content then). */
const MAX_RENAME_CANDIDATES = 400;

/** The file a commit removed that `blob` (at `path`) came from: the same content, else the text most like it. */
async function renamedFrom(c: Ctx, before: string, after: string, blob: string, path: string) {
  const gone = (await changedBlobs(c, before, after)).flatMap((f) =>
    f.a && !f.b ? [{ path: f.path, oid: f.a }] : [],
  );
  const same = gone.find((f) => f.oid === blob);
  if (same) return same.path;
  const texts = gone.filter((f) => isText(f.path));
  if (!isText(path) || texts.length > MAX_RENAME_CANDIDATES) return null;
  const mine = await lines(c, blob);
  let best: string | null = null,
    score = RENAMED;
  for (const f of texts) {
    const s = alike(mine, await lines(c, f.oid));
    if (s >= score) [best, score] = [f.path, s];
  }
  return best;
}

/** How much two files' lines have in common (0..1), indentation aside. */
function alike(a: string[], b: string[]) {
  if (!a.length || !b.length) return 0;
  if (Math.min(a.length, b.length) / Math.max(a.length, b.length) < RENAMED) return 0;
  const trim = (l: string[]) => l.map((s) => s.trim());
  let same = 0;
  for (const r of diffSeq(trim(a), trim(b))) if (r.same) same += r.a1 - r.a0;
  return (2 * same) / (a.length + b.length);
}

async function read(v: FileVersion): Promise<string | null> {
  const c = await context();
  const { tree } = (
    await git.readCommit({
      fs: c.fs,
      dir: DIR,
      oid: v.commit.oid,
      cache: c.cache,
    })
  ).commit;
  const oid = await blobAt(c, tree, v.path);
  if (!oid) return null; // the commit that deleted it
  const { blob } = await git.readBlob({
    fs: c.fs,
    dir: DIR,
    oid,
    cache: c.cache,
  });
  return new TextDecoder().decode(blob);
}

export const folderHistory: HistorySource = { commits, files, fileLog, read };
