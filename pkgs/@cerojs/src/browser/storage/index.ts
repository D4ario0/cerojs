/**
 * A `Ref` that is saved in the browser.
 *
 * `localStorage` only holds text, throws when it is full or blocked, and tells the other tabs about a change
 * but not your own. This keeps a typed value, and everyone who uses the key hears of every change.
 *
 * In `localStorage`, it is there on the next visit and in the other tabs. With `session`, it lasts as long as
 * the tab. It never throws: when the browser blocks storage or it is full, the value lasts as long as the
 * page.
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
 * // React. The last one is what the server renders
 * const value = useSyncExternalStore(theme.subscribe, theme.get, () => "light");
 * ```
 *
 * @example Svelte needs no hook, since what `stored` gives is a store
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

/** How long to keep the value. */
export interface Options {
  /** Save in `sessionStorage`: for this tab only, until it is closed. Default: `false`, in `localStorage`. */
  readonly session?: boolean;
}

type Area = "localStorage" | "sessionStorage";

interface Entry {
  readonly ref: Ref.Ref<any>;
  /** Take the text that another document saved. */
  receive(text: string | null): void;
}

/** One for each key, so everyone who asks for it in the page shares the same `Ref`. Not used on a server. */
const entries: Record<Area, Map<string, Entry>> = {
  localStorage: /* @__PURE__ */ new Map(),
  sessionStorage: /* @__PURE__ */ new Map(),
};
let listening = false;

/**
 * The saved value of a key, or `initial` when there is none. The same key gives the same `Ref`, so you can
 * call it inside a component. Values are saved as JSON, and `undefined` removes the key. So does a value that JSON
 * cannot hold, such as a `BigInt`: it lasts as long as the page.
 *
 * The type is a promise of yours, as nothing checks what was saved. When the shape changes, change the key.
 */
export function stored<A>(key: string, initial: A, { session = false }: Options = {}): Ref.Ref<A> {
  // A server has many users, and must not share a value between them.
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
 * The other tabs tell of their changes to `localStorage`, and the iframes of this one of both. The key is
 * `null` when one clears everything.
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
