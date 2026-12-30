/**
 * A value that changes, and notifies its listeners.
 *
 * A page must react when a theme, a cart or a camera status changes. Many projects add a state library for their
 * framework. A `Ref` is only a value and its listeners, in less than 0.9 KB. One `Ref` works in React, Vue, Svelte
 * or without a framework. A `Ref` has the `subscribe` and `set` methods of a Svelte store, so Svelte accepts it as
 * a store.
 *
 * Use a `Ref` for state in a page or inside one object. On Workers, all requests of an isolate share a module-level
 * `Ref`, and the value is lost with the isolate. Keep durable data in a Durable Object or a database.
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

/** A value that you can read and subscribe to, but not set. */
export interface ReadonlyRef<A> {
  get(): A;
  /**
   * Call the listener now, and after every change. Returns a function that unsubscribes the listener. If a listener
   * throws during `set`, the other listeners still run, and then `set` throws the first exception.
   */
  subscribe(listener: (value: A) => void): () => void;
  /**
   * A read-only `Ref` with a part of the value, or a value computed from it. Its listeners run only when the result
   * of `transform` changes, compared with `equals` (default: `Object.is`). A `transform` that returns a new object
   * or array changes each time, unless you pass `equals`.
   */
  map<B>(transform: (value: A) => B, options?: Options<NoInfer<B>>): ReadonlyRef<B>;
}

/** A `ReadonlyRef` that you can also change. */
export interface Ref<A> extends ReadonlyRef<A> {
  /** Replace the value. Setting an equal value does nothing, so replace objects instead of mutating them. */
  set(value: A): void;
  /** Replace the value with the result of `transform` on the current value. */
  update(transform: (value: A) => A): void;
}

/** The options that decide whether a value changed. */
export interface Options<A> {
  /** Return `true` when two values are the same, so listeners do not run. Default: `Object.is`. */
  readonly equals?: (a: A, b: A) => boolean;
}

/**
 * Make a `Ref` with an initial value. `set` calls the listeners synchronously, before it returns. A `Ref` does not
 * detect mutation inside an object, so replace the object.
 *
 * Pass `equals` to decide when a new value equals the old value. Then the listeners do not run.
 *
 * @example
 * ```ts
 * import { Ref } from "cerojs/state";
 *
 * const point = Ref.make({ x: 0, y: 0 }, { equals: (a, b) => a.x === b.x && a.y === b.y });
 * point.set({ x: 0, y: 0 }); // no listener runs
 * ```
 */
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
