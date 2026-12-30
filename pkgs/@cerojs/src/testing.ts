/**
 * `expectOk` and `expectError` return the typed value or error of a result, or fail the test.
 *
 * A hand-written `if (result.ok)` around an `expect` has a flaw. When the result fails, the `expect` never runs
 * and the test passes. `expectOk` and `expectError` fail the test instead, and the failure message shows the
 * actual outcome.
 *
 * Both functions work in any test runner that reports thrown errors. They do not compare values: pass the returned
 * value to your `expect`.
 *
 * @example
 * ```ts
 * import { expectError, expectOk } from "cerojs/testing";
 *
 * const user = await expectOk(findUser("1"));
 * expect(user.name).toBe("Ada");
 *
 * const error = await expectError(findUser("2"), "NotFound");
 * expect(error.id).toBe(2);
 * ```
 * @module
 */

import { isError } from "./_internal/errors.ts";
import type { Result } from "./result.ts";

type AnyResult = Result<any, any>;
type Outcome = AnyResult | PromiseLike<AnyResult>;
type Settled<R> = R extends PromiseLike<infer Inner> ? Inner : R;
type SameTiming<R, T> = R extends PromiseLike<any> ? Promise<T> : T;
type ErrorOf<R> = Result.InferError<Settled<R>>;
type TagOf<R> = Extract<ErrorOf<R>, { readonly _tag: string }>["_tag"];

function describe(value: unknown): string {
  if (isError(value))
    return value.message && value.message !== value.name
      ? `${value.name}: ${value.message}`
      : value.name;
  try {
    return JSON.stringify(value) ?? String(value);
  } catch {
    return String(value);
  }
}

type Fail = (message: string, cause: unknown) => never;

/**
 * Run `read` on the settled result. `settle` captures the stack before it awaits. The stack starts at the caller,
 * so the runner points at the line in the test.
 */
function settle(
  result: Outcome,
  caller: Function,
  read: (result: AnyResult, fail: Fail) => unknown,
): unknown {
  const site: { stack?: string } = {};
  (Error as { captureStackTrace?: (target: object, below: Function) => void }).captureStackTrace?.(
    site,
    caller,
  );
  const frames = site.stack?.slice(site.stack.indexOf("\n"));
  const fail: Fail = (message, cause) => {
    const error = new Error(message, { cause });
    if (frames) error.stack = `Error: ${message}${frames}`;
    throw error;
  };
  return "then" in result ? (async () => read(await result, fail))() : read(result, fail);
}

/**
 * Return the value of a successful result. A failed result fails the test, with its error as `cause`.
 * `expectOk` takes a `Result`, an `AsyncResult` or a promise of a `Result`. `await` the call for the last two.
 *
 * @category assertions
 */
export function expectOk<R extends Outcome>(
  result: R,
): SameTiming<R, Result.InferValue<Settled<R>>> {
  return settle(result, expectOk, (r, fail) => {
    if (!r.ok) fail(`Expected Ok, got ${describe(r.error)}`, r.error);
    return r.value;
  }) as never;
}

/**
 * Return the error of a failed result. With the `tag` argument, the error must have that `_tag`, and the return type
 * narrows to that error. A tag that is not in the error type does not compile. A success fails the test. With
 * `tag`, an error with another tag also fails the test.
 *
 * @category assertions
 */
export function expectError<R extends Outcome>(result: R): SameTiming<R, ErrorOf<R>>;
export function expectError<R extends Outcome, Tag extends TagOf<R> & string>(
  result: R,
  tag: Tag,
): SameTiming<R, Extract<ErrorOf<R>, { readonly _tag: Tag }>>;
export function expectError(result: Outcome, tag?: string): unknown {
  return settle(result, expectError, (r, fail) => {
    const expected = tag ?? "an error";
    if (r.ok) fail(`Expected ${expected}, got Ok: ${describe(r.value)}`, undefined);
    if (tag !== undefined && r.error?._tag !== tag) {
      fail(`Expected ${expected}, got ${describe(r.error)}`, r.error);
    }
    return r.error;
  });
}
