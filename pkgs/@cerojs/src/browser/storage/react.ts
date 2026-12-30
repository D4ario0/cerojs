"use client";
/** Saved values in React 18 or later. @module */

import { useCallback, useState, useSyncExternalStore } from "react";
import { stored, type Options } from "./index.ts";

/**
 * Like `useState`, but saved in the browser with {@link stored}. All components that use the key share the value.
 * With `localStorage`, the value also reaches other tabs and the next visit.
 *
 * The server and the first render in the page use `initial`, so both renders match. The saved value appears right
 * after.
 *
 * @example
 * ```tsx
 * import { useStored } from "cerojs/browser/storage/react";
 *
 * const [theme, setTheme] = useStored<"light" | "dark">("app:theme", "light");
 * ```
 */
export function useStored<A>(
  key: string,
  initial: A,
  options?: Options,
): [value: A, set: (next: A | ((current: A) => A)) => void] {
  // An object literal argument is new on every render, and React needs a stable value.
  const [first] = useState(() => initial);
  const ref = stored(key, first, options);
  const value = useSyncExternalStore(ref.subscribe, ref.get, () => first);
  // A function is never a value here, as JSON has none.
  const set = useCallback(
    (next: A | ((current: A) => A)) =>
      typeof next === "function" ? ref.update(next as (current: A) => A) : ref.set(next),
    [ref],
  );
  return [value, set];
}
