"use client";
/** Saved values in React 18 or later. @module */

import { useCallback, useState, useSyncExternalStore } from "react";
import { stored, type Options } from "./index.ts";

/**
 * Like `useState`, saved in the browser as {@link stored} does: it is there on the next visit, and in
 * every component and tab that uses the key.
 *
 * A server renders `initial`, and so does the first render in the page, so that they match. The saved value
 * comes right after.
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
  // An object written in the call is a new one on every render, and React needs the same.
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
