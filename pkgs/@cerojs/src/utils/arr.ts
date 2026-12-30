/**
 * Array functions that JavaScript lacks: `zip`, `chunks`, `uniqueBy` and `partition`.
 *
 * For example, send 1,234 items to an API that takes 100 per call, or split import rows into good and bad lists.
 * Every function returns new arrays. Only `chunks` can fail, with `InvalidSize`.
 *
 * To group items, use `Object.groupBy`. To get the index of each item, use `items.entries()`. For lists that do not
 * fit in memory, `Stream` has `zip`, `chunks` and `partitionResults`.
 *
 * @example
 * ```ts
 * import { Arr } from "cerojs/utils";
 *
 * Arr.zip(["Ada", "Bob"], [10, 20]); // [["Ada", 10], ["Bob", 20]]
 * Arr.chunks([1, 2, 3, 4, 5], 2); // Ok([[1, 2], [3, 4], [5]])
 * ```
 * @module
 */

import { Result } from "../result.ts";
import { TaggedError } from "../tagged-error.ts";

/** The `size` passed to `chunks` is not a safe integer of at least 1. */
export class InvalidSize
  extends /* @__PURE__ */ TaggedError("InvalidSize")<{
    size: number;
    message: string;
  }> {}

/**
 * Pair the items of two lists by position, such as names and scores. The result has the length of the shorter list.
 * `zip` drops the extra items of the longer list without a failure.
 */
export const zip = <A, B>(first: readonly A[], second: readonly B[]): [A, B][] =>
  Array.from({ length: Math.min(first.length, second.length) }, (_, index) => [
    first[index]!,
    second[index]!,
  ]);

/**
 * Split into lists of `size` items, to work in batches. The last list can be shorter. A `size` that is not a safe
 * integer of at least 1 is an `InvalidSize`.
 */
export function chunks<T>(items: readonly T[], size: number): Result<T[][], InvalidSize> {
  if (!Number.isSafeInteger(size) || size < 1) {
    return InvalidSize.fail({
      size,
      message: `size must be a safe integer of at least 1, got ${size}`,
    });
  }
  const out: T[][] = [];
  for (let start = 0; start < items.length; start += size)
    out.push(items.slice(start, start + size));
  return Result.ok(out);
}

/**
 * Keep the first item for each key, in order. Keys compare as in a `Set`, so two objects with equal content are two
 * different keys.
 * For plain values, `[...new Set(items)]` is enough.
 *
 * @example
 * ```ts
 * import { Arr } from "cerojs/utils";
 *
 * Arr.uniqueBy([{ id: 1 }, { id: 2 }, { id: 1 }], (user) => user.id); // [{ id: 1 }, { id: 2 }]
 * ```
 */
export function uniqueBy<T>(items: readonly T[], keyOf: (item: T) => unknown): T[] {
  const seen = new Set<unknown>();
  return items.filter((item) => {
    const key = keyOf(item);
    if (seen.has(key)) return false;
    seen.add(key);
    return true;
  });
}

/**
 * Split into two lists: the items that pass the test, and the other items. Both lists keep the order. A type guard
 * narrows the types of both lists.
 *
 * @example
 * ```ts
 * import { Arr } from "cerojs/utils";
 *
 * const [numbers, texts] = Arr.partition([1, "a", 2], (item) => typeof item === "number");
 * // numbers: number[] is [1, 2], texts: string[] is ["a"]
 * ```
 */
export function partition<T, Kept extends T>(
  items: readonly T[],
  test: (item: T) => item is Kept,
): [Kept[], Exclude<T, Kept>[]];
export function partition<T>(items: readonly T[], test: (item: T) => boolean): [T[], T[]];
export function partition<T>(items: readonly T[], test: (item: T) => boolean): [T[], T[]] {
  const passed: T[] = [];
  const rest: T[] = [];
  for (const item of items) (test(item) ? passed : rest).push(item);
  return [passed, rest];
}
