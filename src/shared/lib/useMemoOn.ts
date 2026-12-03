import { useRef } from "react";

/** Like `useMemo`, but worked out again only when one of `keys` changes, whatever else `compute` reads (for a value
 *  that should follow some changes and not others, e.g. a step played, not typing).
 *
 *  It keeps the value in a ref written during render. If React throws a render away (a transition, Suspense,
 *  StrictMode's second pass), a value worked out in it stays kept, and a later render with the same `keys` reuses it
 *  even though it read props/state that never committed. Fine for the callers here (useScreen, Timeline, Board): the
 *  `keys` are what the value depends on that matters. */
export function useMemoOn<T>(keys: readonly unknown[], compute: () => T): T {
  const memo = useRef<{ keys: readonly unknown[]; value: T } | null>(null);
  const was = memo.current;
  if (!was || was.keys.length !== keys.length || was.keys.some((k, i) => !Object.is(k, keys[i])))
    memo.current = { keys, value: compute() };
  return memo.current!.value;
}
