/** IndexedDB in promises: the browser's own storage (browser backend, settings, GitHub's pending changes). */

export function openDb(name: string, upgrade?: (db: IDBDatabase) => void) {
  return new Promise<IDBDatabase>((resolve, reject) => {
    const r = indexedDB.open(name, 1);
    r.addEventListener("upgradeneeded", () => upgrade?.(r.result));
    r.addEventListener("success", () => resolve(r.result));
    r.addEventListener("error", () => reject(r.error ?? new Error("IndexedDB request failed")));
  });
}

export function req<T>(r: IDBRequest<T>) {
  return new Promise<T>((resolve, reject) => {
    r.addEventListener("success", () => resolve(r.result));
    r.addEventListener("error", () => reject(r.error ?? new Error("IndexedDB request failed")));
  });
}
