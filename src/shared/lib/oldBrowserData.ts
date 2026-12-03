import { req } from "./idb";

/** Browser-only storage was removed on 2026-11-29. Its files are in the "files" store of the "game-tools" database;
 *  the first time a mode is set up after that, they're brought over to it. Delete this file (and the "files" store
 *  in workspace.ts) once everyone has opened the app since. */

type Stored = { text: string; mtime: number };

/** Copy the tool files the old storage still holds over to the place in use now (only those that aren't there yet),
 *  then empty it. Returns how many files were copied. */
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
  for (let i = 0; i < keys.length; i++) {
    const path = keys[i];
    if (typeof path !== "string") continue;
    if (await to.exists(path)) continue;
    await to.write(path, vals[i].text);
    copied++;
  }
  await req(files("readwrite").clear());
  return copied;
}
