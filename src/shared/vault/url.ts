import { useNavigate, useParams } from "@tanstack/react-router";
import { useEffect, useEffectEvent, useRef } from "react";
import type { VaultStore } from "./store";

/** Keeps the address in step with the open file (/notes/CANON/01_Characters/Rin, /scenes/scenes/sc_2025_04_04_fri: the
 *  path inside the tool's root, without its extension), both ways: opening a file adds a history entry, back/forward and typed
 *  addresses open the file. Renames, deletes and the like replace the entry. Also starts the store. */
export function useVaultUrl(store: VaultStore, base: "/notes" | "/scenes") {
  const { root } = store.config;
  const ext = store.config.ext ?? ".md";
  const toUrl = (path: string | null) =>
    path ? (root ? path.slice(root.length + 1) : path).slice(0, -ext.length) : "";
  const fromUrl = (splat: string) => (splat ? [root, splat + ext].filter(Boolean).join("/") : null);

  const params: { _splat?: string } = useParams({ strict: false });
  const splat = params._splat ?? "";
  const navigate = useNavigate();
  const ready = store((s) => s.ready);
  const path = store((s) => s.path);
  const opened = store((s) => s.opened);
  const seen = useRef(opened);
  const first = useRef(splat);

  // the routes are typed per tool; both have the same shape
  const go = (p: string | null, replace: boolean) =>
    p
      ? navigate({ to: `${base}/$` as "/notes/$", params: { _splat: toUrl(p) }, replace })
      : navigate({ to: base, replace });

  const start = useEffectEvent(() => store.getState().init(fromUrl(first.current)));
  useEffect(() => start(), []);

  // file → address
  const showFile = useEffectEvent(() => {
    const push = opened !== seen.current;
    seen.current = opened;
    if (!ready || toUrl(path) === splat) return;
    void go(path, !push);
  });
  useEffect(() => showFile(), [path, opened, ready]);

  // address → file
  const openAddress = useEffectEvent(() => {
    if (!ready) return;
    const s = store.getState();
    if (toUrl(s.path) === splat) return;
    const want = fromUrl(splat);
    if (!want) return void go(s.path, true);
    void s.open(want).then(() => {
      const now = store.getState().path;
      if (toUrl(now) !== splat) void go(now, true); // it didn't open (gone?): show what's open instead
    });
  });
  useEffect(() => openAddress(), [splat, ready]);
}
