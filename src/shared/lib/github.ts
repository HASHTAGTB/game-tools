import {
  branchHead,
  call,
  GitHubError,
  gitRemote,
  inFlight,
  kv,
  onAccountChange,
  rawBlob,
  REPO,
  repoPath,
} from "./githubApi";
import { blobPointer, blobSha, isText, type LfsObject } from "./git/objects";
import { lfsDownload } from "./git/lfs";
import { GIT_PROXY } from "./env";
import { isUnder } from "./paths";
import { useSaveStatus, type SaveEngine, type SaveResult, type Versions } from "./saveEngine";
import type { Entry, FileData } from "./workspace";

/** The "GitHub only" mode: the vault as the GitHub repository, used through GitHub's REST API, so the static build
 *  works in any browser.
 *
 *  Nothing is pushed on its own. Tools write as usual, but their writes are kept as *pending changes* in this browser
 *  (IndexedDB, so they survive a reload or going offline). Save (`githubEngine.save`) pushes them all as one commit.
 *  Reads show the pending version over the repo's.
 *
 *  Each pending change remembers the repo's version of the file it started from (`base`, a blob sha). If someone
 *  else pushed a different version in the meantime, the commit stops and names those files instead of overwriting.
 *
 *  Change times (`mtime`) are made up: the file's blob sha as a number, pending or not, so a file keeps its time when
 *  it gets saved. Tools only compare them for equality, to notice when a file changed somewhere else. */

/** A pending change: new text, a deletion (`text` null), or, for a moved file, the repo blob it keeps (`sha`, with
 *  `text` null). Moves go by blob, so images and other binary files are moved without being read. */
type Pending = { text: string | null; sha?: string; base: string | null; mtime: number };
const deleted = (p: Pending) => p.text === null && !p.sha;
type Tree = { head: string; tree: string; files: Map<string, string>; at: number };

/** How long the repo's file list counts as current. Checking costs nothing while the branch hasn't moved (304). */
const FRESH_MS = 15_000;

// ---------------------------------------------------------------- pending changes (this browser)

let pending: Map<string, Pending> | null = null;
let tree: Tree | null = null;
let treeLoad: Promise<Tree> | null = null;
/** Bumped whenever `tree` is replaced from outside `loadTree`, so a load that started earlier can't put back an older tree. */
let treeGen = 0;
const blobs = new Map<string, string>();

// another account may see another repo state
onAccountChange(() => setTree(null));

async function pend() {
  if (!pending) {
    const saved = await kv<[string, Pending][] | undefined>("readonly", (s) => s.get("pending"));
    pending ??= new Map(saved ?? []);
  }
  return pending;
}

// Writes to IndexedDB run in order, so an older snapshot never lands after a newer one.
let persisting: Promise<unknown> = Promise.resolve();
function changed() {
  const snap = [...pending!];
  persisting = persisting.then(
    () => kv("readwrite", (s) => s.put(snap, "pending")),
    () => {},
  );
  notify();
}
const notify = () => useSaveStatus.setState({ paths: [...pending!.keys()].sort() });

// ---------------------------------------------------------------- the repo's files

/** The branch's current file list. Re-checked when older than FRESH_MS, or always with `force`. */
async function currentTree(force = false): Promise<Tree> {
  if (tree && !force && Date.now() - tree.at < FRESH_MS) return tree;
  if (treeLoad) return treeLoad;
  const p: Promise<Tree> = loadTree().finally(() => {
    if (treeLoad === p) treeLoad = null;
  });
  return (treeLoad = p);
}

/** Put in a tree known some other way (right after a commit), or none (another account). Loads still running can no
 *  longer replace it. */
function setTree(t: Tree | null) {
  treeGen++;
  treeLoad = null;
  tree = t;
}

async function loadTree(): Promise<Tree> {
  const gen = treeGen;
  const keep = (t: Tree) => (gen === treeGen ? (tree = t) : (tree ?? t));
  const head = await branchHead();
  if (tree?.head === head) return keep({ ...tree, at: Date.now() });
  const commit = (await call<{ tree: { sha: string } }>("GET", `${repoPath}/git/commits/${head}`))
    .data;
  const files = new Map<string, string>();
  await walk(commit.tree.sha, "", files);
  return keep({ head, tree: commit.tree.sha, files, at: Date.now() });
}

type TreeEntry = { path: string; type: string; sha: string };

/** Every file under the tree `sha`. GitHub cuts long recursive listings short (`truncated`); then each folder is
 *  listed on its own, so no file goes missing (a missing file would look new, and saving would overwrite it). */
async function walk(sha: string, prefix: string, files: Map<string, string>): Promise<void> {
  const all = (
    await call<{ tree: TreeEntry[]; truncated: boolean }>(
      "GET",
      `${repoPath}/git/trees/${sha}?recursive=1`,
    )
  ).data;
  const add = (e: TreeEntry) => {
    if (e.type === "blob") files.set(prefix + e.path, e.sha);
  };
  if (!all.truncated) {
    all.tree.forEach(add);
    return;
  }
  const top = (
    await call<{ tree: TreeEntry[]; truncated: boolean }>("GET", `${repoPath}/git/trees/${sha}`)
  ).data;
  if (top.truncated)
    throw new GitHubError(
      0,
      `GitHub can't list the folder "${prefix || "/"}" in full (too many files in it).`,
    );
  top.tree.forEach(add);
  await Promise.all(
    top.tree.filter((e) => e.type === "tree").map((e) => walk(e.sha, `${prefix + e.path}/`, files)),
  );
}

const bytesToText = (b64: string) =>
  new TextDecoder().decode(
    Uint8Array.from(atob(b64.replaceAll(/\s/g, "")), (ch) => ch.charCodeAt(0)),
  );

async function blob(sha: string) {
  let text = blobs.get(sha);
  if (text === undefined) {
    const b = (
      await call<{ content: string; encoding: string }>("GET", `${repoPath}/git/blobs/${sha}`)
    ).data;
    text = b.encoding === "base64" ? bytesToText(b.content) : b.content;
    blobs.set(sha, text);
  }
  return text;
}

/** The blob sha of `text`, remembering the text for it (it's known without asking GitHub). */
async function textSha(text: string) {
  const sha = await blobSha(text);
  blobs.set(sha, text);
  return sha;
}

/** A blob sha as a change time (48 bits fit a JS number exactly). */
const shaTime = (sha: string) => parseInt(sha.slice(0, 12), 16);

/** The repo's version a change to `path` starts from: the one its pending change started from, else the current one. */
const baseOf = (ps: Map<string, Pending>, t: Tree, path: string) =>
  ps.has(path) ? ps.get(path)!.base : (t.files.get(path) ?? null);

// ---------------------------------------------------------------- binary files and Git LFS

/** Bytes read so far, by blob sha (a blob never changes, so neither does what it resolves to). */
const bytesBySha = new Map<string, Promise<Blob | null>>();

/** Downloaded files, kept across reloads by git blob sha (a blob never changes). A hit needs no request at all: not
 *  the pointer from the API (rate limit), not the LFS download (monthly LFS bandwidth). Older entries are kept by LFS
 *  content hash; they move to their sha when read. Entries for blobs no longer on the branch are dropped once per page
 *  load. The Cache API needs a secure context (localhost and GitHub Pages are); without one every load downloads again. */
const LFS_CACHE = "game-tools-lfs";
const lfsKey = (oid: string) => `https://lfs.invalid/${oid}`;
const shaKey = (sha: string) => `https://blob.invalid/${sha}`;
let cacheP: Promise<Cache | null> | null = null;
const bytesCache = () =>
  (cacheP ??=
    typeof caches === "undefined"
      ? Promise.resolve(null)
      : caches.open(LFS_CACHE).catch(() => null));
const cachePut = (key: string, b: Blob) =>
  bytesCache()
    .then((c) => c?.put(key, new Response(b, { headers: { "Content-Type": b.type } })))
    .catch(() => {});

/** Drops cached blobs the branch no longer has (replaced or deleted images), so the cache doesn't only grow. */
let pruned = false;
function pruneCache(t: Tree) {
  if (pruned) return;
  pruned = true;
  const keep = new Set(t.files.values());
  for (const p of pending?.values() ?? []) if (p.sha) keep.add(p.sha);
  setTimeout(async () => {
    const c = await bytesCache();
    if (!c) return;
    for (const r of await c.keys().catch(() => [])) {
      const m = /^https:\/\/blob\.invalid\/([0-9a-f]+)$/.exec(r.url);
      if (m && !keep.has(m[1])) c.delete(r).catch(() => {});
    }
  }, 5_000);
}

/** The bytes of blob `sha` at `path`: from the cache, else from GitHub (and then cached). */
async function blobBytes(sha: string, path: string): Promise<Blob | null> {
  const c = await bytesCache();
  const hit = await c?.match(shaKey(sha)).catch(() => {});
  if (hit) return hit.blob();
  const raw = await batchedBlob(sha);
  if (!raw) return null;
  const ptr = await blobPointer(raw);
  const b = ptr ? await lfsBytes(ptr, path) : raw;
  if (b) await cachePut(shaKey(sha), b);
  return b;
}

/** Blobs asked for within BATCH_MS of each other come in one git fetch (git/pack.ts) instead of one REST call each:
 *  a picker scrolling into view asks for dozens at once. Without the proxy, or when the fetch fails, each is asked
 *  for on its own as before. */
const BATCH_MS = 30;
const BATCH_MAX = 400;
let batch: Map<string, ((b: Promise<Blob | null>) => void)[]> | null = null;

function batchedBlob(sha: string): Promise<Blob | null> {
  if (!GIT_PROXY) return rawBlob(sha);
  return new Promise((done) => {
    if (!batch) {
      const mine = (batch = new Map());
      setTimeout(() => {
        if (batch === mine) batch = null;
        void sendBatch(mine);
      }, BATCH_MS);
    }
    const waiting = batch.get(sha);
    if (waiting) waiting.push(done);
    else batch.set(sha, [done]);
    if (batch.size >= BATCH_MAX) {
      const full = batch;
      batch = null;
      void sendBatch(full);
    }
  });
}

async function sendBatch(b: Map<string, ((r: Promise<Blob | null>) => void)[]>) {
  if (!b.size) return;
  let got: Map<string, Uint8Array> | null = null;
  try {
    const [{ fetchBlobs }, remote] = await Promise.all([import("./git/pack"), gitRemote()]);
    got = await fetchBlobs(remote, [...b.keys()]);
  } catch (e) {
    console.warn("game-tools: fetching files in one go failed, asking one by one:", e);
  }
  for (const [sha, waiting] of b) {
    const bytes = got?.get(sha);
    const r = bytes ? Promise.resolve(new Blob([bytes as Uint8Array<ArrayBuffer>])) : rawBlob(sha);
    for (const done of waiting) done(r);
  }
}

/** The file a pointer stands for, from Git LFS (through the proxy, as the synced folder gets it). Null when it can't
 *  be had (no proxy on this site, offline). */
async function lfsBytes(obj: LfsObject, path: string): Promise<Blob | null> {
  const cache = await bytesCache();
  const hit = await cache?.match(lfsKey(obj.oid)).catch(() => {});
  if (hit) {
    cache!.delete(lfsKey(obj.oid)).catch(() => {}); // the caller keeps it by blob sha from now on
    return hit.blob();
  }
  try {
    const remote = await gitRemote();
    const bytes = (await inFlight(() => lfsDownload(remote, [obj]))).get(obj.oid)!;
    return new Blob([bytes as Uint8Array<ArrayBuffer>]);
  } catch (e) {
    console.warn(`game-tools: couldn't download ${path} from Git LFS:`, e);
    return null;
  }
}

// ---------------------------------------------------------------- the Store

export const github = {
  async read(path: string): Promise<FileData | null> {
    const p = (await pend()).get(path);
    if (p?.sha) return { text: await blob(p.sha), mtime: p.mtime };
    if (p) return p.text === null ? null : { text: p.text, mtime: p.mtime };
    const sha = (await currentTree()).files.get(path);
    return sha ? { text: await blob(sha), mtime: shaTime(sha) } : null;
  },

  /** A file's bytes. Media in the game repo is in Git LFS, which the Git Data API only shows as a pointer; then the
   *  real file comes from Git LFS (see lfsBytes). Pending text changes are returned as they are. */
  async readBytes(path: string): Promise<Blob | null> {
    const p = (await pend()).get(path);
    if (p && !p.sha) return p.text === null ? null : new Blob([p.text]);
    const t = await currentTree();
    pruneCache(t);
    const sha = p?.sha ?? t.files.get(path);
    if (!sha) return null;
    let b = bytesBySha.get(sha);
    if (!b) {
      b = blobBytes(sha, path);
      b.catch(() => bytesBySha.delete(sha));
      bytesBySha.set(sha, b);
    }
    return b;
  },

  async write(path: string, text: string): Promise<number> {
    const [ps, t, sha] = await Promise.all([pend(), currentTree(), textSha(text)]);
    const remote = t.files.get(path) ?? null;
    const base = baseOf(ps, t, path);
    if (sha === remote && base === remote) {
      // back to what the repo has: nothing to save
      if (ps.delete(path)) changed();
    } else {
      ps.set(path, { text, base, mtime: shaTime(sha) });
      changed();
    }
    // the same time it will have once saved, so saving doesn't look like a change made somewhere else
    return shaTime(sha);
  },

  async remove(path: string): Promise<void> {
    const [ps, t] = await Promise.all([pend(), currentTree()]);
    markRemoved(ps, t, path);
    changed();
  },

  async list(dir: string): Promise<Entry[]> {
    const [ps, t] = await Promise.all([pend(), currentTree()]);
    const prefix = dir ? `${dir}/` : "";
    const out = new Map<string, Entry>();
    const add = (path: string, kind: "file" | "directory") => {
      if (!path.startsWith(prefix)) return;
      const [name, ...more] = path.slice(prefix.length).split("/");
      if (name && (!out.has(name) || more.length))
        out.set(name, { name, kind: more.length ? "directory" : kind });
    };
    // folders come from the files in them, not the repo's folder list: a folder whose files were all moved or deleted
    // here is gone (git keeps no empty folders either)
    for (const [f] of t.files) {
      const p = ps.get(f);
      if (!p || !deleted(p)) add(f, "file");
    }
    for (const [f, p] of ps) if (!deleted(p)) add(f, "file");
    return [...out.values()];
  },

  async stat(path: string): Promise<number | null> {
    const p = (await pend()).get(path);
    if (p) return deleted(p) ? null : p.mtime;
    const sha = (await currentTree()).files.get(path);
    return sha ? shaTime(sha) : null;
  },

  async move(from: string, to: string): Promise<void> {
    const [ps, t] = await Promise.all([pend(), currentTree()]);
    const live = filesUnder(ps, t, from);
    if (!live.length) throw new Error(`${from} doesn't exist`);
    if (filesUnder(ps, t, to).length) throw new Error(`${to} already exists`);
    for (const path of live) {
      const dest = to + path.slice(from.length);
      const p = ps.get(path);
      const remote = t.files.get(dest) ?? null;
      const base = baseOf(ps, t, dest);
      const sha = p ? p.sha : t.files.get(path)!;
      if (p && !p.sha) ps.set(dest, { text: p.text, base, mtime: p.mtime });
      else if (sha === remote && base === remote) ps.delete(dest); // moved back to where the repo has it
      else ps.set(dest, { text: null, sha, base, mtime: shaTime(sha!) });
      markRemoved(ps, t, path);
    }
    changed();
  },

  async removeDir(dir: string): Promise<void> {
    const [ps, t] = await Promise.all([pend(), currentTree()]);
    for (const path of filesUnder(ps, t, dir)) markRemoved(ps, t, path);
    changed();
  },

  async mkdir(): Promise<void> {},
};

/** Files (not deleted) that are `path` itself or inside the folder `path`. */
function filesUnder(ps: Map<string, Pending>, t: Tree, path: string) {
  const inside = (f: string) => isUnder(f, path);
  const out = new Set<string>();
  for (const f of t.files.keys()) if (inside(f) && !(ps.has(f) && deleted(ps.get(f)!))) out.add(f);
  for (const [f, p] of ps) if (inside(f) && !deleted(p)) out.add(f);
  return [...out];
}

function markRemoved(ps: Map<string, Pending>, t: Tree, path: string) {
  const base = baseOf(ps, t, path);
  if (base === null && !t.files.has(path)) ps.delete(path); // only ever existed here
  else ps.set(path, { text: null, base, mtime: 0 });
}

// ---------------------------------------------------------------- saving

/** Push every pending change as one commit. Stops, changing nothing, if any of those files changed on GitHub since
 *  it was first edited here (see `keepMine` and `discard`). */
async function commit(message: string): Promise<SaveResult> {
  const ps = await pend();
  for (let attempt = 0; ; attempt++) {
    const res = await commitOnce(ps, message, attempt < 2);
    if (res !== "again") return res;
  }
}

type Snap = [string, Pending][];

/** The tree entry that writes a pending file (an uploaded blob, a deletion, or its text). */
function entryOf([path, p]: Snap[number]) {
  if (p.sha) return { path, mode: "100644", type: "blob", sha: p.sha };
  if (p.text === null) return { path, mode: "100644", type: "blob", sha: null };
  return { path, mode: "100644", type: "blob", content: p.text };
}

/** One try at committing what's pending. "again": someone pushed between reading the branch and moving it (and
 *  `retry` allows another go): check again on top of their commit. */
async function commitOnce(
  ps: Map<string, Pending>,
  message: string,
  retry: boolean,
): Promise<SaveResult | "again"> {
  const snap: Snap = [...ps];
  if (!snap.length) return { ok: true, files: 0, sha: "" };
  const t = await currentTree(true);
  const conflicts = snap
    .filter(([path, p]) => (t.files.get(path) ?? null) !== p.base)
    .map(([path]) => path);
  if (conflicts.length) return { ok: false, conflicts };

  const newTree = (
    await call<{ sha: string }>("POST", `${repoPath}/git/trees`, {
      base_tree: t.tree,
      tree: snap.map(entryOf),
    })
  ).data;
  const made = (
    await call<{ sha: string }>("POST", `${repoPath}/git/commits`, {
      message,
      tree: newTree.sha,
      parents: [t.head],
    })
  ).data;
  try {
    await call("PATCH", `${repoPath}/git/refs/heads/${encodeURIComponent(REPO.branch)}`, {
      sha: made.sha,
      force: false,
    });
  } catch (e) {
    if (retry && e instanceof GitHubError && e.status === 422) return "again";
    throw e;
  }
  await committed(ps, snap, t, { head: made.sha, tree: newTree.sha });
  return { ok: true, files: snap.length, sha: made.sha };
}

/** After the commit: the branch now holds exactly what was sent. Build that file list here rather than asking GitHub,
 *  which could still answer with the tree from before the commit; what was saved is no longer pending. */
async function committed(
  ps: Map<string, Pending>,
  snap: Snap,
  t: Tree,
  made: { head: string; tree: string },
) {
  const files = new Map(t.files);
  for (const [path, p] of snap) {
    if (p.sha) files.set(path, p.sha);
    else if (p.text === null) files.delete(path);
    else files.set(path, await textSha(p.text));
  }
  setTree({ ...made, files, at: Date.now() });
  for (const [path, p] of snap) {
    const now = ps.get(path);
    if (now === p) ps.delete(path); // saved as it is now
    else if (now) now.base = files.get(path) ?? null; // edited again while saving: still pending, on top of this commit
  }
  changed();
}

// ---------------------------------------------------------------- comparing (the Changes view)

const textAt = async (path: string, sha: string | null) =>
  sha === null ? null : isText(path) ? blob(sha) : "";
/** A pending change's own text: null if it deletes the file. */
const pendingText = (path: string, p: Pending) =>
  deleted(p) ? Promise.resolve(null) : p.sha ? textAt(path, p.sha) : Promise.resolve(p.text);

/** Drop pending changes (all of them, or just `paths`), going back to GitHub's version. */
async function discard(paths?: string[]) {
  const ps = await pend();
  for (const path of paths ?? [...ps.keys()]) ps.delete(path);
  changed();
}

export const githubEngine: SaveEngine = {
  savedLabel: "On GitHub",
  start: () => {
    pend().then(notify, () => {});
  },
  refresh: () => currentTree(true).then(() => {}),
  save: commit,
  discard,
  // dropping the change here shows GitHub's version
  takeTheirs: discard,

  /** Every unsaved change: the file as the repo had it where the change started (`a`) and as it is here (`b`). */
  async pendingVersions(): Promise<Versions[]> {
    const ps = await pend();
    return Promise.all(
      [...ps].map(async ([path, p]) => ({
        path,
        a: await textAt(path, p.base),
        b: await pendingText(path, p),
        binary: !isText(path),
      })),
    );
  },

  /** For files that changed on GitHub too: where this browser's change started (`o`), its version (`a`) and GitHub's
   *  now (`b`). */
  async conflictVersions(paths: string[]): Promise<Versions[]> {
    const [ps, t] = await Promise.all([pend(), currentTree(true)]);
    return Promise.all(
      paths.flatMap((path) => {
        const p = ps.get(path);
        if (!p) return [];
        return [
          (async () => {
            return {
              path,
              o: await textAt(path, p.base),
              a: await pendingText(path, p),
              b: await textAt(path, t.files.get(path) ?? null),
              binary: !isText(path),
            };
          })(),
        ];
      }),
    );
  },

  /** A pending change on top of GitHub's version now, or none if it is GitHub's version. Binary files can only keep
   *  mine or take theirs. */
  async settle(path: string, text: string | null) {
    const [ps, t] = await Promise.all([pend(), currentTree(true)]);
    const remote = t.files.get(path) ?? null;
    if (text === null) {
      if (remote === null) ps.delete(path);
      else ps.set(path, { text: null, base: remote, mtime: 0 });
    } else {
      const sha = await textSha(text);
      if (sha === remote) ps.delete(path);
      else ps.set(path, { text, base: remote, mtime: shaTime(sha) });
    }
    changed();
  },

  /** Keep this browser's version, so the next save overwrites theirs. */
  async keepMine(paths: string[]) {
    const [ps, t] = await Promise.all([pend(), currentTree(true)]);
    for (const path of paths) {
      const p = ps.get(path);
      if (p) p.base = t.files.get(path) ?? null;
    }
    changed();
  },
};
