/**
 * Get the value or the error out of a result in a test, typed, or fail the test.
 *
 * A test of a result needs to look inside it. Written by hand, that is an `if (result.ok)` around the
 * `expect`, and when the result fails the `expect` never runs and the test passes. These two fail instead, and
 * say with which error.
 *
 * They work in any runner that reports thrown errors, and compare nothing themselves: pass what they return to
 * your `expect`.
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
 * Run `read` on the settled result. The stack is captured before awaiting and starts at the caller,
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
 * Return the value of a successful result. A failure fails the test, with the error as `cause`.
 * Takes a `Result`, or an `AsyncResult` or promise of one, which you `await`.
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
 * Return the error of a failed result. With a tag, the error must have that tag and its type is
 * narrowed to it. A tag the result cannot fail with does not compile. A success, or another error,
 * fails the test.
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
