/**
 * The `Result` type, which a function that can fail returns, and how to make and read a result.
 *
 * This page is the reference. To learn why `Result` exists, start with [the Result type](/cerojs/docs/result).
 *
 * ## Make one
 *
 * A result is a success with a `value`, or a failure with an `error`:
 *
 * ```ts
 * import { Result, TaggedError } from "cerojs";
 *
 * class OutOfStock extends TaggedError("OutOfStock")<{ left: number }> {}
 *
 * const reserve = Result.fn("reserve")((quantity: number, left: number) => {
 *   if (quantity > left) return OutOfStock.fail({ left });
 *   return Result.ok(left - quantity);
 * }); // (quantity: number, left: number) => Result<number, OutOfStock>
 * ```
 *
 * {@link Result.fn} puts the errors of every `return` in one `Result` type. Without `Result.fn`, TypeScript lists each
 * `return` apart, such as `Result.Error<OutOfStock> | Result.Ok<number>`, unless you write the return type. Both
 * types mean the same, but the list is harder to read.
 *
 * | You have | Write |
 * | --- | --- |
 * | A value | `Result.ok(value)`, or `Result.ok()` when there is nothing to give back |
 * | A new failure | `OutOfStock.fail({ left })` |
 * | An error that already exists | `Result.error(error)` |
 * | Code that throws, or a promise that rejects | {@link Result.try} |
 * | A promise that already holds a result | {@link Result.fromAsync} |
 *
 * An error can be any value except `undefined`. A result with an `undefined` error is a success. Prefer a
 * `TaggedError`, because `match` has a case for each error name.
 *
 * ## Get the value out
 *
 * `value` is there only after you check `ok`. Before that, its type includes `undefined`:
 *
 * ```ts
 * import { Result } from "cerojs";
 * import { Num } from "cerojs/utils";
 *
 * const price = Num.parseFixed("12.50", 2); // Result<number, NumError>
 *
 * if (price.ok) console.log(price.value); // 1250
 * else console.error(price.error.message);
 * ```
 *
 * | You want | Use | On a failure |
 * | --- | --- | --- |
 * | An answer for every case | {@link result.match} | Runs the case of that error |
 * | To check and go on | `if (!result.ok) return result` | Returns the failed result to your caller |
 * | The value, or a fixed one | {@link result.getOrDefault} | Gives the default |
 * | The value, or one made from the error | {@link result.getOrElse} | Calls your function with the error |
 * | The value or `null` | {@link result.getOrNull} | Gives `null` |
 * | The value, in a script or a test | {@link result.getOrThrow} | Throws the error |
 *
 * ## Write several steps
 *
 * Give {@link Result.fn} a generator, and `yield*` takes the value out of each step. The first step that fails
 * ends the function, and the function returns the failure of that step:
 *
 * ```ts
 * import { Result, TaggedError } from "cerojs";
 * import { Num } from "cerojs/utils";
 *
 * class TooExpensive extends TaggedError("TooExpensive")<{ cents: number }> {}
 *
 * const total = Result.fn("total")(function* (price: string, quantity: string) {
 *   const cents = yield* Num.parseFixed(price, 2); // number, or stop with NumError
 *   const count = yield* Num.parseInteger(quantity);
 *   if (cents * count > 100_000) return yield* TooExpensive.make({ cents: cents * count });
 *   return cents * count; // a plain value: it becomes Result.ok
 * }); // (price: string, quantity: string) => Result<number, NumError | TooExpensive>
 * ```
 *
 * - **Write `yield*`, with the star.** `yield` alone gives you no types.
 * - **Asynchronous steps** need `async function*`. The function then returns an `AsyncResult`, and `yield*` waits
 *   for each step, so there is no `await` before a function that returns one.
 * - **`finally` blocks run** when a step fails, so you can release what you opened.
 * - **Exceptions are not failures.** An exception thrown in the body reaches the caller, as in any function.
 *
 * To run steps once, in place, use {@link Result.gen}.
 *
 * ## Change a result
 *
 * Each method returns a result. It skips your function when the result is not the kind in the "Runs on" column:
 *
 * | Method | Runs on | Your function returns | You get |
 * | --- | --- | --- | --- |
 * | {@link result.map} | Success | A new value | A success with the new value |
 * | {@link result.flatMap} | Success | Another result | The result from your function |
 * | {@link result.filterOrFail} | Success | Whether to keep the value | The same success, or your error |
 * | {@link result.tap} | Success | Nothing, or a check that can fail | The same result, or the failure of the check |
 * | {@link result.mapError} | Failure | A new error | A failure with the new error |
 * | {@link result.recover} | Failure | A value, or another result | A success, or the result from your function |
 * | {@link result.tapError} | Failure | Nothing | The same failure |
 *
 * ```ts
 * import { Num } from "cerojs/utils";
 *
 * const discount = (text: string) =>
 *   Num.parseInteger(text)
 *     .filterOrFail((percent) => percent <= 50, () => "TooMuch" as const) // NumError | "TooMuch"
 *     .map((percent) => percent / 100)
 *     .recover((error) => (error === "TooMuch" ? 0.5 : 0)); // Result<number, never>
 * ```
 *
 * None of these methods catches an exception from your function. Only {@link Result.try} catches exceptions.
 *
 * ## Do several at once
 *
 * {@link Result.all} takes a list of results and gives every value, or the first failure in list order. Call the
 * functions inside the list, so that all calls start together:
 *
 * ```ts
 * import { Result, type AsyncResult } from "cerojs";
 *
 * declare function getUser(id: number): AsyncResult<{ name: string }, "NoUser">;
 * declare function getOrders(id: number): AsyncResult<number[], "Offline">;
 *
 * const account = Result.fn("account")(async function* (id: number) {
 *   const [user, orders] = yield* Result.all([getUser(id), getOrders(id)]);
 *   return { user, orders };
 * }); // (id: number) => AsyncResult<{ user, orders }, "NoUser" | "Offline">
 * ```
 *
 * `Result.all` waits for every item in the list, even after one item gives a failed result.
 *
 * ## Send it to another Worker
 *
 * A `Result` is a class instance, and RPC carries only data. The sender turns the result into a plain object with
 * {@link Result.serialize}. The receiver turns the object back into a result with {@link Result.deserialize}.
 *
 * @module
 */

import {
  type AsyncResult,
  type IfGeneratorAsync,
  type InferGeneratorError,
  type InferGeneratorReturn,
  type Result as ResultBase,
  ResultFactory,
} from "./_internal/result-typescript/result.ts";

export { AsyncResult } from "./_internal/result-typescript/result.ts";

/**
 * Types for narrowing outcomes and extracting values and errors from operations.
 *
 * @category types
 */
export namespace Result {
  /** A failed result whose `error` is an `E`. Construct it with `Result.error(error)`. */
  export type Error<E> = ResultBase<never, E, false>;
  /** A successful result whose `value` is a `V`. Construct it with `Result.ok(value)`. */
  export type Ok<V> = ResultBase<V, never, true>;
  /**
   * Extract the failure type from a result or async result. Other types produce `never`.
   *
   * @example
   * ```ts
   * import type { Result } from "cerojs";
   *
   * type Lookup = Result<number, "missing" | "denied">;
   * type Failure = Result.InferError<Lookup>; // "missing" | "denied"
   * ```
   */
  export type InferError<T> =
    T extends AsyncResult<any, infer Error>
      ? Error
      : T extends Result<any, infer Error>
        ? Error
        : never;
  /**
   * Extract the success type from a result or async result. Other types pass through unchanged.
   *
   * @example
   * ```ts
   * import type { AsyncResult, Result } from "cerojs";
   *
   * type Count = Result.InferValue<AsyncResult<number, Error>>; // number
   * ```
   */
  export type InferValue<T> =
    T extends AsyncResult<infer Value, any>
      ? Value
      : T extends Result<infer Value, any>
        ? Value
        : T;
  /**
   * Infer the return type of `Result.gen` from a generator instance.
   * The error type includes failures from delegated results and the returned result.
   *
   * @example
   * ```ts
   * import { Result } from "cerojs";
   *
   * function* count() {
   *   const items = yield* Result.ok(["apple", "pear"]);
   *   return items.length;
   * }
   * type Count = Result.InferResultFromGenerator<ReturnType<typeof count>>;
   * ```
   */
  export type InferResultFromGenerator<T> = T extends Generator | AsyncGenerator
    ? IfGeneratorAsync<
        T,
        AsyncResult<InferGeneratorReturn<T>, InferGeneratorError<T>>,
        Result<InferGeneratorReturn<T>, InferGeneratorError<T>>
      >
    : never;
}

type Ok<Value> = [Value] extends [never] ? never : Result.Ok<Value>;
type Error<Err> = [Err] extends [never] ? never : Result.Error<Err>;

/**
 * An operation that either succeeds with a value or fails with an expected error.
 * Check `ok` to narrow the union before accessing `value` or `error`.
 *
 * @typeParam Value - The success value. Use `void` for a successful operation without a value.
 * @typeParam Err - The possible failures. Use a union for multiple failure cases.
 *
 * @example
 * ```ts
 * import { Result } from "cerojs";
 *
 * function divide(a: number, b: number): Result<number, "zero"> {
 *   return b === 0 ? Result.error("zero") : Result.ok(a / b);
 * }
 *
 * const result = divide(6, 2);
 * if (result.ok) console.log(result.value); // 3
 * else console.error(result.error);
 * ```
 *
 * @category types
 */
export type Result<Value, Err> = Ok<Value> | Error<Err>;

/**
 * The functions that make and combine results. A result holds a value or an error.
 *
 * TypeScript checks what a function returns, but not what it throws. So the compiler sees each failure that a
 * function returns. Each step adds its errors to the error type.
 *
 * @example
 * ```ts
 * import { Result } from "cerojs";
 *
 * const total = Result.gen(function* () {
 *   const price = yield* Result.ok(12);
 *   const quantity = yield* Result.ok(3);
 *   return price * quantity;
 * });
 * console.log(total.getOrThrow()); // 36
 * ```
 *
 * @category construction
 */
export const Result: typeof ResultFactory = ResultFactory;
