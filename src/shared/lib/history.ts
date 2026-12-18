import { isText } from "./git/objects";

/** The folder's git history for the History popup: commits, and per commit the files it changed with line counts
 *  (never their content). Only from a local `.git` at the top of the story folder: the dev server runs git there
 *  (server/api.ts), the picked-folder modes read it in the browser (git/history.ts). modes.ts says which. */

export type Commit = {
  oid: string;
  /** First parent; null for the very first commit. */
  parent: string | null;
  author: string;
  /** ms */
  time: number;
  /** The first line. */
  message: string;
};

export type FileChange = {
  path: string;
  status: "added" | "deleted" | "changed";
  added: number;
  removed: number;
  /** Media and other non-text files: no line counts. */
  binary: boolean;
};

/** A commit that changed one file, and the file's path in it (renames are followed back). */
export type FileVersion = { commit: Commit; path: string };

export type HistorySource = {
  /** Commits from HEAD back, newest first. null: the folder has no .git. */
  commits(skip: number, limit: number): Promise<Commit[] | null>;
  files(c: Commit): Promise<FileChange[]>;
  /** The commits that changed the file at `path`, newest first (the File history view). `onAt`: the date of each
   *  commit the search goes back through, as it gets there (only where the search is slow enough to show it). */
  fileLog(path: string, onAt?: (ms: number) => void): Promise<FileVersion[]>;
  /** A file's text as a commit had it; null: the commit has no such file (it deleted it). Throws when it can't be
   *  read. */
  read(v: FileVersion): Promise<string | null>;
};

async function get<T>(url: string): Promise<T> {
  const r = await fetch(url);
  const data = await r.json().catch(() => ({}));
  if (!r.ok) throw new Error(data?.error ?? r.statusText);
  return data as T;
}

/** The dev server's folder: git runs on the server. */
export const serverHistory: HistorySource = {
  commits: (skip, limit) => get(`/api/git/log?skip=${skip}&limit=${limit}`),
  files: async (c) => {
    const files = await get<Omit<FileChange, "binary">[]>(
      `/api/git/files?oid=${c.oid}&parent=${c.parent ?? ""}`,
    );
    return files.map((f) => {
      const binary = !isText(f.path);
      return binary ? { ...f, binary, added: 0, removed: 0 } : { ...f, binary };
    });
  },
  fileLog: async (path) =>
    (await get<FileVersion[] | null>(`/api/git/file-log?path=${encodeURIComponent(path)}`)) ?? [],
  read: async (v) =>
    (
      await get<{ text: string | null }>(
        `/api/git/show?oid=${v.commit.oid}&path=${encodeURIComponent(v.path)}`,
      )
    ).text,
};
