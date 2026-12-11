import { folderFs } from "./fs"; // first: it gives isomorphic-git the Buffer it needs
import git, { type PromiseFsClient, type TreeEntry } from "isomorphic-git";
import { diffSeq } from "../diff/seq";
import type { Commit, FileChange, HistorySource } from "../history";
import { limiter } from "../toolState";
import { folderRoot, type DirHandle } from "../workspace";
import { isText } from "./objects";

/** The History popup's source for a picked folder (with or without GitHub): its own `.git`, read in the browser. */

const DIR = "/";
const readLimit = limiter(16);

type Ctx = { root: DirHandle; f: ReturnType<typeof folderFs>; fs: PromiseFsClient; cache: object };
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
 *  lists commits twice after a merge.) */
async function commits(skip: number, limit: number): Promise<Commit[] | null> {
  const c = await context();
  if (!(await hasGit(c))) return null;
  const head = await git.resolveRef({ fs: c.fs, dir: DIR, ref: "HEAD" }).catch(() => null);
  if (!head) return []; // a fresh repository without commits
  const read = (oid: string) => git.readCommit({ fs: c.fs, dir: DIR, oid, cache: c.cache });
  const seen = new Set([head]);
  const queue: Read[] = [await read(head)];
  const out: Read[] = [];
  while (queue.length && out.length < skip + limit) {
    // the newest waiting commit; the first queued wins a tie, as in git
    let at = 0;
    for (let i = 1; i < queue.length; i++)
      if (queue[i].commit.committer.timestamp > queue[at].commit.committer.timestamp) at = i;
    const [next] = queue.splice(at, 1);
    out.push(next);
    const parents = next.commit.parent.filter((p) => !seen.has(p));
    for (const p of parents) seen.add(p);
    queue.push(...(await Promise.all(parents.map(read))));
  }
  return out.slice(skip).map(({ oid, commit }) => ({
    oid,
    parent: commit.parent[0] ?? null,
    author: commit.author.name,
    time: commit.author.timestamp * 1000,
    message: commit.message.split("\n")[0],
  }));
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

export const folderHistory: HistorySource = { commits, files };
