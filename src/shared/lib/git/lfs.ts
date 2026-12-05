import { GIT_PROXY } from "../env";
import { REPO, type Remote } from "../githubApi";
import type { FolderFs } from "./fs";
import { sha256, type LfsObject } from "./objects";

/** Git LFS, done the way git-lfs does it: media files are committed as small pointer files (objects.ts), and the
 *  real bytes go to GitHub's LFS storage. The batch API and the storage it points to don't answer web pages, so every
 *  request goes through the proxy. Used by both modes that save to GitHub: GitHub only downloads (github.ts), the
 *  synced folder also uploads.
 *
 *  Unlike git-lfs, nothing is written to `.git/lfs/objects/`: Chrome forbids writing in `.git` outside the few paths
 *  isomorphic-git needs (SecurityError). The bytes live in the working files; `.git/lfs` is only read, when git-lfs
 *  on the computer filled it.
 *  https://github.com/git-lfs/git-lfs/blob/main/docs/api/batch.md */

type Action = { href: string; header?: Record<string, string> };
type BatchObject = LfsObject & {
  actions?: { download?: Action; upload?: Action; verify?: Action };
  error?: { code: number; message: string };
};

/** A URL through the proxy: https://host/path → <proxy>/host/path. */
export const viaProxy = (url: string) => `${GIT_PROXY}/${url.replace(/^https?:\/\//, "")}`;
export const basic = (token: string) => `Basic ${btoa(`x-access-token:${token}`)}`;

/** The batch API takes at most this many objects per request. */
const BATCH = 100;

async function batch(
  remote: Remote,
  operation: "download" | "upload",
  objects: LfsObject[],
): Promise<BatchObject[]> {
  const res = await fetch(viaProxy(`${remote.url}/info/lfs/objects/batch`), {
    method: "POST",
    headers: {
      Accept: "application/vnd.git-lfs+json",
      "Content-Type": "application/vnd.git-lfs+json",
      Authorization: basic(remote.token),
    },
    body: JSON.stringify({
      operation,
      transfers: ["basic"],
      objects,
      ref: { name: `refs/heads/${REPO.branch}` },
      hash_algo: "sha256",
    }),
  });
  if (!res.ok)
    throw new Error(`Git LFS refused the ${operation} (${res.status} ${res.statusText}).`);
  return (await res.json()).objects ?? [];
}

const failed = (o: BatchObject) => {
  if (o.error) throw new Error(`Git LFS: ${o.error.message} (${o.oid.slice(0, 8)}).`);
};

// ---------------------------------------------------------------- download and upload

/** Download LFS objects (checked against their hash), asking GitHub once per hundred. */
export async function lfsDownload(
  remote: Remote,
  objects: LfsObject[],
): Promise<Map<string, Uint8Array>> {
  const out = new Map<string, Uint8Array>();
  for (let i = 0; i < objects.length; i += BATCH) {
    const answer = await batch(remote, "download", objects.slice(i, i + BATCH));
    await Promise.all(
      answer.map(async (o) => {
        failed(o);
        const a = o.actions?.download;
        if (!a) throw new Error(`Git LFS has no download for ${o.oid.slice(0, 8)}.`);
        const res = await fetch(viaProxy(a.href), { headers: a.header });
        if (!res.ok)
          throw new Error(`Couldn't download a media file from Git LFS (${res.status}).`);
        const b = new Uint8Array(await res.arrayBuffer());
        if ((await sha256(b)) !== o.oid)
          throw new Error(`A media file from Git LFS came back damaged (${o.oid.slice(0, 8)}).`);
        out.set(o.oid, b);
      }),
    );
  }
  return out;
}

const localPath = (oid: string) => `.git/lfs/objects/${oid.slice(0, 2)}/${oid.slice(2, 4)}/${oid}`;

/** The bytes of LFS objects: from the folder's `.git/lfs/objects` if git-lfs left them there, else downloaded. */
export async function lfsGet(
  f: FolderFs,
  remote: Remote,
  objects: LfsObject[],
): Promise<Map<string, Uint8Array>> {
  const out = new Map<string, Uint8Array>();
  const missing: LfsObject[] = [];
  for (const o of objects) {
    const local = await f.bytes(localPath(o.oid));
    if (local && local.length === o.size) out.set(o.oid, local);
    else missing.push(o);
  }
  for (const [oid, b] of await lfsDownload(remote, missing)) out.set(oid, b);
  return out;
}

/** An object's bytes for uploading: the working file it was committed from (if still the same), else git-lfs's copy
 *  in `.git/lfs`. */
async function localBytes(f: FolderFs, o: LfsObject, path: string | undefined) {
  const work = path ? await f.bytes(path) : null;
  if (work && work.length === o.size && (await sha256(work)) === o.oid) return work;
  const kept = await f.bytes(localPath(o.oid));
  return kept && kept.length === o.size ? kept : null;
}

/** Upload the objects GitHub doesn't have yet (it says which), read from the working files at `paths` (oid → path).
 *  Before pushing commits that point to them. */
export async function lfsPut(
  f: FolderFs,
  remote: Remote,
  objects: LfsObject[],
  paths: Map<string, string>,
) {
  for (let i = 0; i < objects.length; i += BATCH) {
    const answer = await batch(remote, "upload", objects.slice(i, i + BATCH));
    for (const o of answer) {
      failed(o);
      if (o.actions?.upload)
        await upload(f, o, paths.get(o.oid), o.actions.upload, o.actions.verify);
    } // none: GitHub has it already
  }
}

/** Upload one file where GitHub says, and confirm it if asked to. */
async function upload(
  f: FolderFs,
  o: BatchObject,
  path: string | undefined,
  up: Action,
  verify: Action | undefined,
) {
  const bytes = await localBytes(f, o, path);
  if (!bytes)
    throw new Error(
      `The media file ${path ?? o.oid.slice(0, 8)} changed or is gone since it was saved, so it can't be uploaded.`,
    );
  const res = await fetch(viaProxy(up.href), {
    method: "PUT",
    headers: { "Content-Type": "application/octet-stream", ...up.header },
    body: bytes as Uint8Array<ArrayBuffer>,
  });
  if (!res.ok) throw new Error(`Uploading a media file to Git LFS failed (${res.status}).`);
  if (!verify) return;
  const r = await fetch(viaProxy(verify.href), {
    method: "POST",
    headers: {
      "Content-Type": "application/vnd.git-lfs+json",
      Accept: "application/vnd.git-lfs+json",
      ...verify.header,
    },
    body: JSON.stringify({ oid: o.oid, size: o.size }),
  });
  if (!r.ok) throw new Error(`Git LFS couldn't confirm an upload (${r.status}).`);
}
