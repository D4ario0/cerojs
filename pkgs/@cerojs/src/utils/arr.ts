/**
 * What JavaScript arrays lack: working with two lists at once, batches, duplicates and splitting in two.
 *
 * An API takes 100 items per call and you have 1,234. An import has good rows and bad ones, and you want both
 * lists. Every function returns a new array. Only `chunks` can fail, for a
 * size that makes no sense.
 *
 * To group use `Object.groupBy`, and for the index of each item `items.entries()`. For lists that do not fit
 * in memory, `Stream` has the same operations.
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

/** The size of a batch is not a whole number of at least 1. */
export class InvalidSize
  extends /* @__PURE__ */ TaggedError("InvalidSize")<{
    size: number;
    message: string;
  }> {}

/** Pair the items of two lists by position. Ends with the shorter one. */
export const zip = <A, B>(first: readonly A[], second: readonly B[]): [A, B][] =>
  Array.from({ length: Math.min(first.length, second.length) }, (_, index) => [
    first[index]!,
    second[index]!,
  ]);

/** Split into lists of `size`, to work in batches. The last one can be shorter. */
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

/** Keep the first item for each key. For plain values, `[...new Set(items)]` is enough. */
export function uniqueBy<T>(items: readonly T[], keyOf: (item: T) => unknown): T[] {
  const seen = new Set<unknown>();
  return items.filter((item) => {
    const key = keyOf(item);
    if (seen.has(key)) return false;
    seen.add(key);
    return true;
  });
}

/** Split in two: the items that pass the test, and the rest. */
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
