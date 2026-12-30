/**
 * Object functions that JavaScript lacks: `pick`, `omit`, `compact` (drop `null` and `undefined`) and `equals`
 * (compare by content).
 *
 * Spread copies every property, and `===` compares references, so two configs with the same content are not `===`.
 * `pick` and `omit` check the keys against the object type, so a misspelled key does not compile. No function
 * changes its input.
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

/** Copy the given keys that are own properties of the object. The copy omits keys that the object does not have. */
export function pick<T extends object, K extends keyof T>(
  object: T,
  keys: readonly K[],
): Pick<T, K> {
  const out = {} as Pick<T, K>;
  for (const key of keys) if (Object.hasOwn(object, key)) out[key] = object[key];
  return out;
}

/**
 * Drop the keys whose value is `null` or `undefined`, at the top level only. `compact` keeps `0`, `false`, `""` and
 * `NaN`. In the type, a key that may be `null` or `undefined` becomes optional, and its value type excludes both.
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

/**
 * Copy the own enumerable properties, except the given keys. The input is not changed. The copy is a plain object,
 * so a copy of a class instance has no class and no prototype methods.
 */
export function omit<T extends object, K extends keyof T>(
  object: T,
  keys: readonly K[],
): Omit<T, K> {
  const out: Record<PropertyKey, unknown> = { ...object } as Record<PropertyKey, unknown>;
  for (const key of keys) delete out[key];
  return out as Omit<T, K>;
}

/**
 * Whether two values have the same content:
 *
 * - Objects, arrays, `Map`, `Set`, `Date`, `RegExp`, errors and byte arrays compare by content.
 * - Two class instances are equal only if they have the same class.
 * - `NaN` equals `NaN`.
 * - `Map` keys and `Set` members compare by identity.
 * - Only string keys of objects count.
 * - Functions are equal only if they are the same reference.
 *
 * An object with a class and no enumerable string keys, such as a `URL` or a `Temporal` value, compares by
 * `toString()`. A platform object without its own `toString`, such as a `Blob`, equals only itself.
 *
 * `equals` cannot see private fields. So two instances of your class can be equal when their private data
 * differs. For
 * errors, `equals` compares name, message and enumerable properties. So it ignores the `cause` of `new Error`.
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
  // An object with a class and no keys keeps its content where `equals` cannot read it, such as a `URL`.
  const prototype = Object.getPrototypeOf(a);
  if (keys.length === 0 && prototype !== Object.prototype && prototype !== null) {
    if (a.toString !== Object.prototype.toString) return String(a) === String(b);
    if (Symbol.toStringTag in a) return false; // a platform object, such as a `Blob`
  }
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
