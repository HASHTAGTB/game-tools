import { useMemo, useState } from "react";
import type { Folds } from "@game-tools/ui/menu";
import { browserPrefs } from "@/shared/lib/toolState";

/** Which groups of a list are closed, kept for this browser (localStorage `key`), like the timeline's sections: for
 *  lists whose tool keeps no view state of its own (the scene list's chapters, a menu list's sections). Everything
 *  starts open. */
export function useStoredFolds(key: string): Folds {
  const prefs = useMemo(
    () =>
      browserPrefs(key, (raw) =>
        Array.isArray(raw.shut) ? raw.shut.filter((x) => typeof x === "string") : [],
      ),
    [key],
  );
  const [shut, setShut] = useState(() => new Set(prefs.read()));
  return useMemo(
    () => ({
      isOpen: (k) => !shut.has(k),
      toggle: (k) =>
        setShut((s) => {
          const n = new Set(s);
          if (!n.delete(k)) n.add(k);
          prefs.write({ shut: [...n] });
          return n;
        }),
    }),
    [shut, prefs],
  );
}
