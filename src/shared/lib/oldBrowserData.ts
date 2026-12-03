import { req } from "./idb";

/** Browser-only storage was removed on 2026-11-29. Its files are in the "files" store of the "game-tools" database;
 *  the first time a mode is set up after that, they're brought over to it. Delete this file (and the "files" store
 *  in workspace.ts) once everyone has opened the app since. */

type Stored = { text: string; mtime: number };

/** Copy the tool files the old storage still holds over to the place in use now (only those that aren't there yet),
 *  then take them out of it. Returns how many files were copied. */
export async function importOldBrowserData(
  db: IDBDatabase,
  to: {
    exists: (path: string) => Promise<boolean>;
    write: (path: string, text: string) => Promise<unknown>;
  },
): Promise<number> {
  const files = (mode: IDBTransactionMode) => db.transaction("files", mode).objectStore("files");
  const [keys, vals] = await Promise.all([
    req(files("readonly").getAllKeys()),
    req<Stored[]>(files("readonly").getAll()),
  ]).catch(() => [[], []] as [IDBValidKey[], Stored[]]);
  if (!keys.length) return 0;
  let copied = 0;
  const done: string[] = [];
  for (let i = 0; i < keys.length; i++) {
    const path = keys[i];
    // A key that isn't a path can't be copied: it stays in the store rather than being lost.
    if (typeof path !== "string") continue;
    if (!(await to.exists(path))) {
      await to.write(path, vals[i].text);
      copied++;
    }
    done.push(path);
  }
  const store = files("readwrite");
  await Promise.all(done.map((path) => req(store.delete(path))));
  return copied;
}
