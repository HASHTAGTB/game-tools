import { create } from "zustand";
import { writeIfUnchanged } from "@/shared/lib/fileSync";
import { jsonText, locationVersion, readFile } from "@/shared/lib/workspace";

/** A small `.game-tools` JSON file that holds one map of entries by key (`{ version: 1, <field>: { key: entry } }`),
 *  read once per location and written whole after each change. Each edit is one key: if someone else changed the
 *  file meanwhile, their file is taken and this one key put on top. Other fields of the file are kept as they are, so
 *  two of these can share a file (each with its own field). */
type KeyedFile<T> = {
  items: Record<string, T>;
  /** the location the file was read from (`locationVersion`), -1 before the first read */
  readFor: number;
  /** the file's change time as last read or written (null: no file) */
  mtime: number | null;
  load: () => Promise<void>;
  /** Set (or with null: remove) the entry for `key` and write the file. A function gets the entry as it is (also
   *  when someone else's write is taken first), for a change that builds on it. */
  save: (key: string, value: T | null | Update<T>) => Promise<void>;
};
type Update<T> = (prev: T | undefined) => T | null;

export function keyedFile<T>(path: string, field: string, clean: (v: T) => T = (v) => v) {
  /** the file's other fields as last read, written back unchanged */
  let rest: Record<string, unknown> = {};
  const parse = (text: string | null): Record<string, T> => {
    try {
      const f = text ? (JSON.parse(text) as Record<string, unknown>) : null;
      const { version: _version, [field]: items, ...others } = f ?? {};
      rest = others;
      return items && typeof items === "object" ? (items as Record<string, T>) : {};
    } catch {
      rest = {};
      return {};
    }
  };
  const sortKeys = <V>(o: Record<string, V>) =>
    Object.fromEntries(Object.entries(o).sort(([a], [b]) => a.localeCompare(b)));
  /** version first, then the fields by name, so the file comes out the same whichever store writes it */
  const fileText = (items: Record<string, T>) =>
    jsonText({ version: 1, ...sortKeys({ ...rest, [field]: sortKeys(items) }) });

  const store = create<KeyedFile<T>>()((set, get) => ({
    items: {},
    readFor: -1,
    mtime: null,
    load: async () => {
      const f = await readFile(path).catch(() => null);
      set({
        items: parse(f?.text ?? null),
        mtime: f?.mtime ?? null,
        readFor: locationVersion(),
      });
    },
    save: async (key, value) => {
      const put = (items: Record<string, T>) => {
        const next = { ...items };
        const v = typeof value === "function" ? (value as Update<T>)(items[key]) : value;
        if (v) next[key] = clean(v);
        else delete next[key];
        return next;
      };
      let items = put(get().items);
      set({ items });
      for (let tries = 0; tries < 3; tries++) {
        const r = await writeIfUnchanged(path, fileText(items), get().mtime);
        if ("mtime" in r) {
          set({ mtime: r.mtime });
          return;
        }
        items = put(parse(r.theirs?.text ?? null));
        set({ items, mtime: r.theirs?.mtime ?? null });
      }
    },
  }));
  /** Reads the file if it wasn't read for this location yet (call from an effect). */
  let asked = -1;
  const ensure = () => {
    const at = locationVersion();
    if (store.getState().readFor === at || asked === at) return;
    asked = at;
    void store.getState().load();
  };
  return Object.assign(store, { ensure });
}
