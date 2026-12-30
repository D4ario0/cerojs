/**
 * A `Ref` that the browser saves.
 *
 * `localStorage` holds only text, throws when it is full or blocked, and reports a change to other tabs but not to
 * your own tab. `stored` keeps a typed value, and every subscriber of the key gets every change.
 *
 * By default the value is in `localStorage`, so the next visit and other tabs see it. With `session: true` the value
 * is in `sessionStorage`, and lasts as long as the tab. A blocked or full storage does not make `stored` throw.
 * Then the value lasts only as long as the page.
 *
 * @example
 * ```ts
 * import { stored } from "cerojs/browser/storage";
 *
 * const theme = stored<"light" | "dark">("app:theme", "light");
 * theme.set("dark"); // saved, and the other tabs know
 *
 * const draft = stored("app:draft", "", { session: true }); // survives a reload, not closing the tab
 *
 * // React. The third argument gives the value that the server renders
 * const value = useSyncExternalStore(theme.subscribe, theme.get, () => "light");
 * ```
 *
 * @example Svelte needs no hook, because `stored` returns a store
 * ```svelte
 * <script lang="ts">
 *   import { stored } from "cerojs/browser/storage";
 *
 *   const theme = stored<"light" | "dark">("app:theme", "light");
 * </script>
 *
 * <select bind:value={$theme}>
 *   <option>light</option>
 *   <option>dark</option>
 * </select>
 * ```
 * @module
 */

import * as Ref from "../../state/ref/index.ts";

/** The options for where to save the value. */
export interface Options {
  /** `true` saves in `sessionStorage`, for this tab until it closes. Default: `false`, in `localStorage`. */
  readonly session?: boolean;
}

type Area = "localStorage" | "sessionStorage";

interface Entry {
  readonly ref: Ref.Ref<any>;
  /** Apply the text that another document saved. */
  receive(text: string | null): void;
}

/** One entry for each key, so all callers in the page share one `Ref`. A server does not use these maps. */
const entries: Record<Area, Map<string, Entry>> = {
  localStorage: /* @__PURE__ */ new Map(),
  sessionStorage: /* @__PURE__ */ new Map(),
};
let listening = false;

/**
 * A `Ref` with the saved value of a key, or `initial` when the key has no value. In a browser, the same key returns
 * the same `Ref`, so you can call `stored` inside a component. On a server, each call returns a new `Ref`.
 *
 * `stored` saves values as JSON. Setting `undefined` removes the key. Setting a value that JSON cannot write, such
 * as a `BigInt`, also removes the key. Such a value lasts only as long as the page.
 *
 * `stored` does not check the saved value against the type `A`. When the shape of `A` changes, use a new key.
 */
export function stored<A>(key: string, initial: A, { session = false }: Options = {}): Ref.Ref<A> {
  // A server has many users, and must not share a value between users.
  if (typeof window === "undefined") return Ref.make(initial);
  if (!listening) window.addEventListener("storage", receive);
  listening = true;
  const area = session ? "sessionStorage" : "localStorage";
  let entry = entries[area].get(key);
  if (!entry) entries[area].set(key, (entry = open(area, key, initial)));
  return entry.ref;
}

function open<A>(area: Area, key: string, initial: A): Entry {
  const parse = (text: string | null): A => {
    try {
      return text === null ? initial : (JSON.parse(text) as A);
    } catch {
      return initial; // saved by something else
    }
  };
  const ref = Ref.make(parse(attempt(() => window[area].getItem(key)) ?? null));
  const set = (value: A): void => {
    // `undefined` for what JSON cannot hold too, so that a reload does not bring back an older value.
    const text = attempt(() => JSON.stringify(value) as string | undefined);
    attempt(() =>
      text === undefined ? window[area].removeItem(key) : window[area].setItem(key, text),
    );
    ref.set(value);
  };
  return {
    ref: { ...ref, set, update: (transform) => set(transform(ref.get())) },
    receive: (text) => ref.set(parse(text)),
  };
}

/**
 * Handle `storage` events: from other tabs for `localStorage`, and from iframes of this tab for both storages. The
 * key is `null` when a document clears the storage.
 */
function receive({ key, newValue, storageArea }: StorageEvent): void {
  for (const area of ["localStorage", "sessionStorage"] as const) {
    if (storageArea !== attempt(() => window[area])) continue;
    for (const [name, entry] of entries[area])
      if (key === null || key === name) entry.receive(newValue);
  }
}

/** Reading a storage throws when the browser blocks it, and writing does when it is full. */
function attempt<T>(run: () => T): T | undefined {
  try {
    return run();
  } catch {
    return undefined;
  }
}
