import { GIT_PROXY } from "../env";
import { REPO, type Remote } from "../githubApi";
import { limiter } from "../toolState";
import type { FolderFs } from "./fs";
import { sha256, type LfsObject } from "./objects";

/** Git LFS, done the way git-lfs does it: media files are committed as small pointer files (objects.ts), and the
 *  real bytes go to GitHub's LFS storage. The batch API and the storage it points to don't answer web pages, so every
 *  request goes through the proxy. Used by both modes that save to GitHub: GitHub only downloads (github.ts), the
 *  synced folder also uploads.
 *
 *  Unlike git-lfs, nothing is written to `.git/lfs/objects/`: Chrome forbids writing in `.git` outside the few paths
 *  isomorphic-git needs (SecurityError). The bytes live in the working files; `.git/lfs` is only read, when git-lfs
 *  on the computer filled it, and only trusted when its hash checks out.
 *
 *  What makes it hold up on a slow line and a big asset update:
 *  - every file is handed on as soon as it's there and checked, a few at a time, so a pull never holds every new
 *    file in memory at once;
 *  - the storage links GitHub hands out expire: a file whose link is about to, or whose storage says no (403), is
 *    asked for again with a fresh link;
 *  - dropped connections, 429 and 5xx answers are tried again, after a wait;
 *  - a file GitHub doesn't have (404/410, pushed without git-lfs) doesn't stop the rest: the caller keeps its
 *    pointer, as git-lfs does, and names it.
 *  https://github.com/git-lfs/git-lfs/blob/main/docs/api/batch.md */

type Action = {
  href: string;
  header?: Record<string, string>;
  expires_in?: number;
  expires_at?: string;
};
type BatchObject = LfsObject & {
  actions?: { download?: Action; upload?: Action; verify?: Action };
  error?: { code: number; message: string };
};

/** A URL through the proxy: https://host/path → <proxy>/host/path. */
export const viaProxy = (url: string) => `${GIT_PROXY}/${url.replace(/^https?:\/\//, "")}`;
export const basic = (token: string) => `Basic ${btoa(`x-access-token:${token}`)}`;

/** The batch API takes at most this many objects per request. */
const BATCH = 100;
/** Files moving at once: downloads are smaller and many, uploads are big and few. */
const DOWNLOADS = 4,
  UPLOADS = 2;
/** A link with less than this left (ms) is asked for again rather than started. */
const EXPIRY_MARGIN = 60_000;
/** Fresh links per file before giving up on storage that keeps saying no. */
const RELINKS = 2;

/** The Cloudflare Worker takes request bodies up to 100 MB (free and Pro plans), so a bigger file can't be uploaded
 *  through it. The proxy inside the local Vite server has no such limit. */
const viaWorker = !/^https?:\/\/(localhost|127\.0\.0\.1)[:/]/.test(GIT_PROXY);
const UPLOAD_LIMIT = viaWorker ? 100 * 1000 * 1000 : Infinity;

// ---------------------------------------------------------------- requests

/** An error that says what failed, where, and the reason the other side gave (GitHub explains quota, permission and
 *  "LFS is off" in the JSON body; S3 and the proxy in XML or text). `status` is kept for deciding what to do next. */
async function failure(
  what: string,
  res: Response,
  url: string,
): Promise<Error & { status: number }> {
  const why = reason(await res.text().catch(() => ""));
  let host = url;
  try {
    host = new URL(url).host;
  } catch {
    /* keep it as it is */
  }
  const msg = `${what} (${res.status} from ${host})${why ? `: ${why}` : "."}`;
  return Object.assign(new Error(msg), { status: res.status });
}

/** The readable part of an error answer: a JSON `message`, S3's `<Message>`, else the text without tags. */
function reason(body: string) {
  try {
    const j = JSON.parse(body) as { message?: unknown };
    if (typeof j.message === "string") return j.message;
  } catch {
    /* not JSON */
  }
  const s3 = /<Message>([^<]*)<\/Message>/.exec(body)?.[1];
  const text =
    s3 ?? body.replaceAll(/<(script|style)[\s\S]*?<\/\1>/gi, " ").replaceAll(/<[^>]+>/g, " ");
  return text.replaceAll(/\s+/g, " ").trim().slice(0, 300);
}

const wait = (ms: number) =>
  new Promise((r) => {
    setTimeout(r, ms);
  });

/** fetch, tried again on a dropped connection, 429 and 5xx (as git-lfs does): three tries, waiting longer each time
 *  or as long as the answer's Retry-After says. Other answers come back as they are. */
async function request(url: string, init: RequestInit, tries = 3): Promise<Response> {
  for (let i = 1; ; i++) {
    let res: Response;
    try {
      res = await fetch(url, init);
    } catch (e) {
      if (i >= tries) throw e;
      await wait(1000 * 3 ** (i - 1));
      continue;
    }
    if ((res.status !== 429 && res.status < 500) || i >= tries) return res;
    const after = Number(res.headers.get("Retry-After"));
    await res.body?.cancel().catch(() => {});
    await wait(after > 0 && after < 60 ? after * 1000 : 1000 * 3 ** (i - 1));
  }
}

async function batch(
  remote: Remote,
  operation: "download" | "upload",
  objects: LfsObject[],
): Promise<BatchObject[]> {
  const url = viaProxy(`${remote.url}/info/lfs/objects/batch`);
  const res = await request(url, {
    method: "POST",
    headers: {
      Accept: "application/vnd.git-lfs+json",
      "Content-Type": "application/vnd.git-lfs+json",
      Authorization: basic(remote.token),
    },
    body: JSON.stringify({
      operation,
      transfers: ["basic"],
      objects: objects.map(({ oid, size }) => ({ oid, size })),
      ref: { name: `refs/heads/${REPO.branch}` },
      hash_algo: "sha256",
    }),
  });
  if (!res.ok)
    throw await failure(`Git LFS refused the ${operation}`, res, `${remote.url}/info/lfs`);
  const out = (await res.json().catch(() => null)) as { objects?: BatchObject[] } | null;
  if (!out || !Array.isArray(out.objects))
    throw new Error(`Git LFS gave an answer that isn't one (${operation}).`);
  return out.objects;
}

/** Whether a link has too little time left to be started (`asked`: when the batch answer came). */
function expiring(a: Action, asked: number) {
  const until =
    a.expires_at !== undefined
      ? Date.parse(a.expires_at)
      : a.expires_in !== undefined
        ? asked + a.expires_in * 1000
        : Infinity;
  return Number.isFinite(until) && until - Date.now() < EXPIRY_MARGIN;
}

/** Runs `run` for every object with the action GitHub hands out for it, `width` at a time, asking GitHub once per
 *  hundred and again for a file whose link is about to expire or that storage turned down (401/403).
 *  `onAnswer` sees each object's answer first and says whether to go on with it (an error it can live with, or
 *  nothing to do). After the first failure no new file is started, and that failure is what's thrown once the files
 *  already moving are done. */
async function transfer(
  remote: Remote,
  operation: "download" | "upload",
  objects: LfsObject[],
  width: number,
  onAnswer: (o: BatchObject) => Action | null,
  run: (o: BatchObject, action: Action) => Promise<void>,
) {
  const queue = [...new Map(objects.map((o) => [o.oid, o])).values()];
  const relinks = new Map<string, number>();
  const again = (o: LfsObject) => {
    const n = (relinks.get(o.oid) ?? 0) + 1;
    relinks.set(o.oid, n);
    if (n > RELINKS) return false;
    queue.push(o);
    return true;
  };
  /** The first failure: no new file is started after it. */
  const failed: unknown[] = [];
  const pool = limiter(width);
  while (queue.length && !failed.length) {
    const chunk = queue.splice(0, BATCH);
    const answer = await batch(remote, operation, chunk);
    const asked = Date.now();
    const byOid = new Map(answer.map((o) => [o.oid, o]));
    const jobs = chunk.map((o) =>
      pool(async () => {
        if (failed.length) return;
        const a = byOid.get(o.oid);
        if (!a)
          throw new Error(`Git LFS left a media file out of its answer (${o.oid.slice(0, 8)}).`);
        const action = onAnswer(a);
        if (!action) return;
        if (expiring(action, asked) && again(o)) return;
        try {
          await run(a, action);
        } catch (e) {
          const status = (e as { status?: number }).status;
          if ((status === 401 || status === 403) && again(o)) return;
          throw e;
        }
      }).catch((e: unknown) => {
        failed.push(e);
      }),
    );
    await Promise.all(jobs);
  }
  if (failed.length) throw failed[0] instanceof Error ? failed[0] : new Error(String(failed[0]));
}

// ---------------------------------------------------------------- downloading

/** What `lfsDownload` and `lfsGet` hand each file to, as soon as it's there and checked. */
type Got = (o: LfsObject, bytes: Uint8Array) => Promise<void>;

/** Download LFS objects, checked against their size and hash, handing each to `got` as it arrives. Returns the ones
 *  GitHub doesn't have (it answered 404 or 410 for them); any other problem throws. */
async function lfsDownload(remote: Remote, objects: LfsObject[], got: Got): Promise<LfsObject[]> {
  const missing: LfsObject[] = [];
  await transfer(
    remote,
    "download",
    objects,
    DOWNLOADS,
    (o) => {
      if (o.error?.code === 404 || o.error?.code === 410) {
        missing.push({ oid: o.oid, size: o.size });
        return null;
      }
      if (o.error) throw new Error(`Git LFS: ${o.error.message} (${o.oid.slice(0, 8)}).`);
      const a = o.actions?.download;
      if (!a) throw new Error(`Git LFS has no download for ${o.oid.slice(0, 8)}.`);
      return a;
    },
    async (o, a) => {
      const res = await request(viaProxy(a.href), { headers: a.header });
      if (!res.ok) throw await failure("Couldn't download a media file from Git LFS", res, a.href);
      const b = new Uint8Array(await res.arrayBuffer());
      if (b.length !== o.size || (await sha256(b)) !== o.oid)
        throw new Error(`A media file from Git LFS came back damaged (${o.oid.slice(0, 8)}).`);
      await got(o, b);
    },
  );
  return missing;
}

/** One object's bytes, from Git LFS (an error says why not). */
export async function lfsObject(remote: Remote, obj: LfsObject): Promise<Uint8Array> {
  let out: Uint8Array | null = null;
  const missing = await lfsDownload(remote, [obj], (_, b) => {
    out = b;
    return Promise.resolve();
  });
  if (out) return out;
  throw new Error(
    missing.length
      ? `GitHub doesn't have this media file in Git LFS (${obj.oid.slice(0, 8)}): it was pushed without git-lfs.`
      : `Git LFS sent nothing for ${obj.oid.slice(0, 8)}.`,
  );
}

const localPath = (oid: string) => `.git/lfs/objects/${oid.slice(0, 2)}/${oid.slice(2, 4)}/${oid}`;

/** git-lfs's copy of an object in the folder's `.git/lfs`, if there is one and its hash checks out (an interrupted
 *  download can leave a broken file of the right size there). */
async function keptCopy(f: FolderFs, o: LfsObject) {
  const b = await f.bytes(localPath(o.oid)).catch(() => null);
  return b && b.length === o.size && (await sha256(b)) === o.oid ? b : null;
}

/** LFS objects handed to `got` one by one: from the folder's `.git/lfs/objects` if git-lfs left a good copy there,
 *  else downloaded. Returns the ones GitHub doesn't have. */
export async function lfsGet(
  f: FolderFs,
  remote: Remote,
  objects: LfsObject[],
  got: Got,
): Promise<LfsObject[]> {
  const rest: LfsObject[] = [];
  for (const o of objects) {
    const local = await keptCopy(f, o);
    if (local) await got(o, local);
    else rest.push(o);
  }
  return rest.length ? lfsDownload(remote, rest, got) : [];
}

// ---------------------------------------------------------------- uploading

/** An object's bytes for uploading: the first working file it was committed from that still has them, else git-lfs's
 *  copy in `.git/lfs`. Everything is checked against the hash. */
async function localBytes(f: FolderFs, o: LfsObject, paths: string[]) {
  for (const p of paths) {
    const work = await f.bytes(p).catch(() => null);
    if (work && work.length === o.size && (await sha256(work)) === o.oid) return work;
  }
  return keptCopy(f, o);
}

const mb = (n: number) => `${Math.round(n / 1e6)} MB`;

/** Upload the objects GitHub doesn't have yet (it says which), read from the working files at `paths` (oid → the
 *  paths it's committed at). Before pushing commits that point to them. */
export async function lfsPut(
  f: FolderFs,
  remote: Remote,
  objects: LfsObject[],
  paths: Map<string, string[]>,
) {
  const name = (o: LfsObject) => paths.get(o.oid)?.[0] ?? `a media file (${o.oid.slice(0, 8)})`;
  const big = objects.filter((o) => o.size > UPLOAD_LIMIT);
  if (big.length)
    throw new Error(
      `${big.map((o) => `${name(o)} (${mb(o.size)})`).join(", ")} ${big.length > 1 ? "are" : "is"} too big to ` +
        `upload through the proxy: it takes up to ${mb(UPLOAD_LIMIT)} per file. Make ${big.length > 1 ? "them" : "it"} ` +
        `smaller, or save with git and git-lfs on the computer.`,
    );
  await transfer(
    remote,
    "upload",
    objects,
    UPLOADS,
    (o) => {
      if (o.error) throw new Error(`Git LFS won't take ${name(o)}: ${o.error.message}.`);
      return o.actions?.upload ?? null; // none: GitHub has it already
    },
    (o, up) => upload(f, o, paths.get(o.oid) ?? [], up, o.actions?.verify, name(o)),
  );
}

/** Upload one file where GitHub says, and confirm it if asked to. */
async function upload(
  f: FolderFs,
  o: BatchObject,
  paths: string[],
  up: Action,
  verify: Action | undefined,
  name: string,
) {
  const bytes = await localBytes(f, o, paths);
  if (!bytes)
    throw new Error(
      `The media file ${name} changed or is gone since it was saved, so it can't be uploaded.`,
    );
  const res = await request(viaProxy(up.href), {
    method: "PUT",
    headers: { "Content-Type": "application/octet-stream", ...up.header },
    body: bytes as Uint8Array<ArrayBuffer>,
  });
  if (!res.ok) throw await failure(`Uploading ${name} to Git LFS failed`, res, up.href);
  await res.body?.cancel().catch(() => {});
  if (!verify) return;
  const r = await request(viaProxy(verify.href), {
    method: "POST",
    headers: {
      "Content-Type": "application/vnd.git-lfs+json",
      Accept: "application/vnd.git-lfs+json",
      ...verify.header,
    },
    body: JSON.stringify({ oid: o.oid, size: o.size }),
  });
  if (!r.ok) throw await failure(`Git LFS couldn't confirm the upload of ${name}`, r, verify.href);
}
