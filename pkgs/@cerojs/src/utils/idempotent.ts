/**
 * Derive an idempotency key from the parts of an operation, so that a retry gets the same key as the first try.
 *
 * A client that retries a payment, or a worker that runs a job twice, must end up with one effect. The
 * storage that stops the second run needs a key that is the same both times. `key` makes that key from a seed:
 * the user id, the method and path, the body, whatever identifies the operation. The seed is written as JSON
 * with sorted keys, so the same values give the same key in any order of fields, then hashed with SHA-256.
 *
 * The seed decides everything. Leave out anything that changes between attempts: timestamps, request ids,
 * nonces, retry counters. Put them in, and every retry gets a new key and the operation runs again. Leave out
 * what tells two operations apart, and they collapse into one: two identical orders from the same user become a
 * single order. `key` does not choose the fields. You do.
 *
 * A key on its own does nothing. Store it with an insert-if-absent that is atomic, such as a unique index or a
 * Durable Object, and reject the second run when the insert fails.
 *
 * Values that JSON would lose are refused, since two different ones would get the same key. A `Map`, a `FormData`
 * and an instance of a class become `{}` or lose their private fields, and `NaN` becomes `null`. Those, and what
 * has no JSON form, are an `IdempotentError`. A `Date` and a `URL` are written as text. `undefined` fields are
 * dropped, as in `JSON.stringify`.
 *
 * @example
 * ```ts
 * import { Idempotent } from "cerojs/utils";
 *
 * const key = yield* Idempotent.key({
 *   userId,
 *   method: request.method,
 *   path: url.pathname,
 *   body: await request.json(),
 * });
 * ```
 * @module
 */

import { Result, type AsyncResult } from "../result.ts";
import { TaggedError } from "../tagged-error.ts";

/** The seed has a value that JSON would lose or cannot write, or the platform has no Web Crypto. */
export class IdempotentError
  extends /* @__PURE__ */ TaggedError("IdempotentError")<{
    cause?: unknown;
    message: string;
  }> {}

/** What JSON would lose in `value`, which was `original` before its `toJSON`. */
function lost(value: unknown, original: unknown, inArray: boolean): string | undefined {
  if (value === null) return original === null ? undefined : "a value that is written as null";
  if (typeof value === "number") return Number.isFinite(value) ? undefined : String(value);
  if (value === undefined) return inArray ? "undefined in an array" : undefined;
  if (typeof value === "function" || typeof value === "symbol") return `a ${typeof value}`;
  if (typeof value !== "object" || Array.isArray(value)) return undefined;
  // The prototype of a plain object is the last one, also when it comes from another realm.
  const prototype: unknown = Object.getPrototypeOf(value);
  if (prototype === null || Object.getPrototypeOf(prototype) === null) return undefined;
  return `an instance of ${(value.constructor as { name?: string } | undefined)?.name || "a class"}`;
}

function canonical(seed: unknown): Result<string, IdempotentError> {
  let problem: string | undefined;
  const written = Result.try(
    () =>
      JSON.stringify(seed, function (this: Record<string, unknown>, field, value: unknown) {
        const found = lost(value, this[field], Array.isArray(this));
        if (found) problem ??= field ? `${found}, in "${field}"` : found;
        if (problem) return undefined;
        if (value === null || typeof value !== "object" || Array.isArray(value)) return value;
        return Object.fromEntries(
          Object.entries(value).sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0)),
        );
      }) as string | undefined,
    (cause) => IdempotentError.make({ cause, message: "The seed cannot be written as JSON" }),
  );
  if (problem) return IdempotentError.fail({ message: `The seed has ${problem}` });
  if (!written.ok) return written;
  return written.value === undefined
    ? IdempotentError.fail({ message: "The seed is undefined" })
    : Result.ok(written.value);
}

/** The key for a seed: SHA-256 of its JSON with sorted keys, in hex, 64 characters. */
export const key = (seed: unknown): AsyncResult<string, IdempotentError> =>
  Result.gen(async function* () {
    const text = yield* canonical(seed);
    // Web Crypto directly: `utils` is a low level, so it imports nothing from `crypto` or `encoding`.
    const digest = yield* Result.try(
      async () => globalThis.crypto.subtle.digest("SHA-256", new TextEncoder().encode(text)),
      (cause) => IdempotentError.make({ cause, message: "Web Crypto is not available" }),
    );
    return Array.from(new Uint8Array(digest), (byte) => byte.toString(16).padStart(2, "0")).join(
      "",
    );
  });
