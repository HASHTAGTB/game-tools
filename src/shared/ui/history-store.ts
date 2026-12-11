import { useEffect } from "react";
import { create } from "zustand";
import type { HistorySource } from "@/shared/lib/history";
import { modeOf } from "@/shared/lib/modes";
import type { Location } from "@/shared/lib/workspace";

/** The History popup's state: whether it's open, and the history of the story folder in use (null: none, so no
 *  History button and no "See what changed" on notices). */
export const useHistory = create<{
  source: HistorySource | null;
  /** Which folder `source` was checked for. */
  key: string;
  open: boolean;
  /** Counts up on every opening: the popup starts on the newest commit again. */
  opened: number;
}>()(() => ({ source: null, key: "", open: false, opened: 0 }));

export const openHistory = () => useHistory.setState((s) => ({ open: true, opened: s.opened + 1 }));
export const closeHistory = () => useHistory.setState({ open: false });

/** Find out whether the location's folder has a .git (once per folder), keeping `useHistory.source` current. */
export function useHistorySource(loc: Location | null) {
  const get = loc?.ready ? modeOf(loc).history : null;
  const key = loc?.ready ? `${loc.mode}:${loc.label}:${loc.name ?? ""}` : "";
  useEffect(() => {
    if (useHistory.getState().key === key) return;
    useHistory.setState({ key, source: null });
    if (!get) return;
    void get()
      .then(async (source) => ((await source.commits(0, 1)) ? source : null))
      .catch(() => null)
      .then((source) => {
        // another folder meanwhile: that one's check answers
        if (useHistory.getState().key === key) useHistory.setState({ source });
      });
  }, [key, get]);
  return useHistory((s) => s.source);
}
