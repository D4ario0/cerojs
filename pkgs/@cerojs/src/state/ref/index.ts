/**
 * A value that changes, and tells who is listening.
 *
 * A theme, a cart, whether the camera is on: something changes and the page has to know. The usual answer is a
 * state library for your framework. A `Ref` is only the value and its listeners, in 0.8 KB, and the same one
 * works in React, Vue, Svelte or none. It has the `subscribe` and `set` of a Svelte store, and works as one.
 *
 * It is for state in a page or inside one object. On Workers a `Ref` at module level is shared by the requests
 * of an isolate and lost with it, so what must last goes in a Durable Object or a database.
 *
 * @example
 * ```ts
 * import { Ref } from "cerojs/state";
 *
 * const cart = Ref.make({ items: 0, note: "" });
 * const items = cart.map(cart => cart.items);
 *
 * const stop = items.subscribe(n => console.log(n)); // logs 0 now
 * cart.update(cart => ({ ...cart, items: 2 })); // logs 2
 * cart.update(cart => ({ ...cart, note: "gift" })); // logs nothing: the count is the same
 * stop();
 * ```
 *
 * @example Svelte needs no hook, since a `Ref` is a store
 * ```svelte
 * <script lang="ts">
 *   import { Ref } from "cerojs/state";
 *
 *   const count = Ref.make(0);
 * </script>
 *
 * <button onclick={() => count.update(n => n + 1)}>{$count}</button>
 * ```
 * @module
 */

/** A value you can read and follow, but not set. */
export interface ReadonlyRef<A> {
  get(): A;
  /**
   * Call the listener now, and after every change. Returns the function that stops it. If one throws, the
   * others still run, and then `set` throws what it threw.
   */
  subscribe(listener: (value: A) => void): () => void;
  /** A view of part of the value, or worked out from it. It changes only when its own result does. */
  map<B>(transform: (value: A) => B, options?: Options<NoInfer<B>>): ReadonlyRef<B>;
}

/** A value that you can also change. */
export interface Ref<A> extends ReadonlyRef<A> {
  /** Replace the value. Setting the same one does nothing, so change objects by replacing them. */
  set(value: A): void;
  /** Replace the value with one made from it. */
  update(transform: (value: A) => A): void;
}

/** How to tell whether a value changed. */
export interface Options<A> {
  /** When two values count as the same. Default: `Object.is`. */
  readonly equals?: (a: A, b: A) => boolean;
}

/** Make a `Ref` with its first value. */
export function make<A>(initial: A, { equals = Object.is }: Options<NoInfer<A>> = {}): Ref<A> {
  const listeners = new Set<() => void>();
  let value = initial;
  let version = 0;

  function set(next: A): void {
    if (equals(value, next)) return;
    value = next;
    const current = ++version;
    const failures: unknown[] = [];
    for (const run of [...listeners]) {
      // A listener that sets again has already told everyone the newer value.
      if (version !== current) break;
      if (!listeners.has(run)) continue;
      try {
        run();
      } catch (error) {
        failures.push(error);
      }
    }
    if (failures.length > 0) throw failures[0];
  }

  return withMap({
    get: () => value,
    set,
    update: (transform: (value: A) => A) => set(transform(value)),
    subscribe(listener: (value: A) => void) {
      const run = () => listener(value); // a new one each time, so the same listener can subscribe twice
      run();
      listeners.add(run);
      return () => void listeners.delete(run);
    },
  });
}

type Readable<A> = Omit<ReadonlyRef<A>, "map">;

const withMap = <A, R extends Readable<A>>(ref: R & Readable<A>): R & ReadonlyRef<A> =>
  Object.assign(ref, {
    map: <B>(transform: (value: A) => B, options?: Options<NoInfer<B>>) =>
      derive(ref, transform, options),
  });

function derive<A, B>(
  source: Readable<A>,
  transform: (value: A) => B,
  { equals = Object.is }: Options<NoInfer<B>> = {},
): ReadonlyRef<B> {
  let from = source.get();
  let to = transform(from);
  const get = (): B => {
    const latest = source.get();
    if (!Object.is(latest, from)) {
      const next = transform(latest);
      from = latest;
      if (!equals(to, next)) to = next;
    }
    return to;
  };
  return withMap<B, Readable<B>>({
    get,
    subscribe(listener) {
      let last: { readonly value: B } | undefined;
      return source.subscribe(() => {
        const value = get();
        if (last && Object.is(last.value, value)) return;
        last = { value };
        listener(value);
      });
    },
  });
}
