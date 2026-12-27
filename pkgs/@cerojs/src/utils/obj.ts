/**
 * What JavaScript objects lack: copying some keys out of one, leaving some out, dropping empty values, and
 * comparing by content.
 *
 * Spread copies everything, and `===` compares references, so two equal configs are not equal. `pick` and
 * `omit` check their keys against the type, so a misspelled one does not compile. Every function returns a
 * new value and leaves its input alone.
 *
 * @example
 * ```ts
 * import { Obj } from "cerojs/utils";
 *
 * Obj.pick(user, ["id", "name"]); // { id, name }, typed as Pick<User, "id" | "name">
 * Obj.omit(user, ["password"]); // every key but password
 * Obj.compact({ a: 0, b: null, c: "" }); // { a: 0, c: "" }
 * Obj.equals({ tags: ["a"] }, { tags: ["a"] }); // true
 * ```
 * @module
 */

/** Copy the keys that are own properties of the object. A key that is not there is left out. */
export function pick<T extends object, K extends keyof T>(
  object: T,
  keys: readonly K[],
): Pick<T, K> {
  const out = {} as Pick<T, K>;
  for (const key of keys) if (Object.hasOwn(object, key)) out[key] = object[key];
  return out;
}

/**
 * Drop the keys whose value is `null` or `undefined`. `0`, `false`, `""` and `NaN` are kept. A key that may
 * be nullish becomes optional, with the value narrowed to what is left.
 */
export function compact<T extends object>(object: T): Compact<T> {
  const out: Record<PropertyKey, unknown> = {};
  for (const key of Reflect.ownKeys(object)) {
    const value = (object as Record<PropertyKey, unknown>)[key];
    if (value != null) out[key] = value;
  }
  return out as Compact<T>;
}

type Compact<T> = {
  [K in keyof T as null extends T[K] ? never : undefined extends T[K] ? never : K]: T[K];
} & {
  [
    K in keyof T as T[K] extends null | undefined
      ? never
      : null extends T[K]
        ? K
        : undefined extends T[K]
          ? K
          : never
  ]?: NonNullable<T[K]>;
};

/** Copy every own property except the given keys. The input is not changed. */
export function omit<T extends object, K extends keyof T>(
  object: T,
  keys: readonly K[],
): Omit<T, K> {
  const out: Record<PropertyKey, unknown> = { ...object } as Record<PropertyKey, unknown>;
  for (const key of keys) delete out[key];
  return out as Omit<T, K>;
}

/**
 * Whether two values have the same content. Objects, arrays, `Map`, `Set`, `Date`, `RegExp`, errors and
 * byte arrays are compared inside, and a class instance only equals one of the same class. `NaN` equals
 * `NaN`. Keys of a `Map` and members of a `Set` are compared by identity, and only string keys of objects
 * count. Functions and other values are equal only if they are the same reference.
 */
export function equals(a: unknown, b: unknown): boolean {
  return same(a, b, new Map());
}

function same(a: unknown, b: unknown, seen: Map<object, object>): boolean {
  if (a === b || Object.is(a, b)) return true;
  if (typeof a !== "object" || typeof b !== "object" || a === null || b === null) return false;
  // A cycle that comes back to a pair already being compared counts as equal.
  if (seen.get(a) === b) return true;
  seen.set(a, b);
  if (Object.getPrototypeOf(a) !== Object.getPrototypeOf(b)) return false;

  if (a instanceof Date) return Object.is(a.getTime(), (b as Date).getTime());
  if (a instanceof RegExp)
    return a.source === (b as RegExp).source && a.flags === (b as RegExp).flags;
  if (a instanceof Error) {
    const other = b as Error;
    if (a.name !== other.name || a.message !== other.message) return false;
  }
  if (a instanceof Map) {
    const other = b as Map<unknown, unknown>;
    if (a.size !== other.size) return false;
    for (const [key, value] of a)
      if (!other.has(key) || !same(value, other.get(key), seen)) return false;
    return true;
  }
  if (a instanceof Set) {
    const other = b as Set<unknown>;
    if (a.size !== other.size) return false;
    for (const value of a) if (!other.has(value)) return false;
    return true;
  }
  if (a instanceof ArrayBuffer)
    return bytesEqual(new Uint8Array(a), new Uint8Array(b as ArrayBuffer));
  if (ArrayBuffer.isView(a)) {
    const view = b as ArrayBufferView;
    return bytesEqual(
      new Uint8Array(a.buffer, a.byteOffset, a.byteLength),
      new Uint8Array(view.buffer, view.byteOffset, view.byteLength),
    );
  }
  if (Array.isArray(a)) {
    const other = b as unknown[];
    if (a.length !== other.length) return false;
    for (let i = 0; i < a.length; i++) if (!same(a[i], other[i], seen)) return false;
    return true;
  }

  const keys = Object.keys(a);
  if (keys.length !== Object.keys(b).length) return false;
  for (const key of keys) {
    if (!Object.hasOwn(b, key)) return false;
    if (!same((a as Record<string, unknown>)[key], (b as Record<string, unknown>)[key], seen))
      return false;
  }
  return true;
}

function bytesEqual(a: Uint8Array, b: Uint8Array): boolean {
  if (a.length !== b.length) return false;
  for (let i = 0; i < a.length; i++) if (a[i] !== b[i]) return false;
  return true;
}
