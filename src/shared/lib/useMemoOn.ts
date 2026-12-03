import { useRef } from "react";

/** Like `useMemo`, but worked out again only when one of `keys` changes, whatever else `compute` reads (for a value
 *  that should follow some changes and not others, e.g. a step played, not typing). */
export function useMemoOn<T>(keys: readonly unknown[], compute: () => T): T {
  const memo = useRef<{ keys: readonly unknown[]; value: T } | null>(null);
  const was = memo.current;
  if (!was || was.keys.length !== keys.length || was.keys.some((k, i) => !Object.is(k, keys[i])))
    memo.current = { keys, value: compute() };
  return memo.current!.value;
}
