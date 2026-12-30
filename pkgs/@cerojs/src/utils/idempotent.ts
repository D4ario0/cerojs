/**
 * Derive an idempotency key from the parts of an operation, so that a retry gets the same key as the first attempt.
 *
 * A client that retries a payment, or a worker that runs a job twice, must cause only one effect. The storage that
 * stops the second run needs the same key both times. `Idempotent.key` makes the key from a seed: data that
 * identifies the operation, such as user id, method, path and body. `key` writes the seed as JSON with sorted
 * object keys, then hashes the JSON with SHA-256. So the field order does not change the key.
 *
 * You choose the fields of the seed, and the fields decide the key:
 *
 * - Leave out values that change between attempts, such as timestamps, request ids, nonces and retry counters.
 *   With such a value in the seed, each retry gets a new key and the operation runs again.
 * - Include the values that distinguish two operations. Without them, two separate orders with the same content
 *   from one user get one key, and only one order happens.
 *
 * A key alone does not prevent a second run. Store the key with an atomic insert-if-absent, such as a unique index
 * or a Durable Object. When the insert fails, reject the second run.
 *
 * `key` refuses values that JSON would lose, because two different seeds could then get the same key. For example,
 * JSON writes a `Map` as `{}` and `NaN` as `null`. A `Map`, `NaN` or a class instance without `toJSON` is an
 * `IdempotentError`. A value without a JSON form is also an `IdempotentError`. `key` writes a `Date` and a `URL` as
 * text. It drops `undefined` object fields, as `JSON.stringify` does.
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

/** The seed has a value that JSON would lose or cannot write, or Web Crypto failed or is missing. */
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

/**
 * The key for a seed: SHA-256 of the JSON of the seed with sorted object keys, as 64 hex characters. Store the key
 * with the operation, so that a retry finds the first attempt.
 *
 * `key` fails with an `IdempotentError` for a seed that JSON would lose or cannot write. Examples are `NaN`, an
 * invalid date, a `BigInt`, a `Map`, a cycle and an `undefined` seed. `key` ignores `undefined` fields and symbol
 * keys. The order of array items changes the key.
 *
 * Put in the seed only the values that identify the operation. A timestamp gives every retry a new key. SHA-256
 * does not hide a seed that is easy to guess, such as a phone number.
 *
 * @example
 * ```ts
 * import { Idempotent } from "cerojs/utils";
 *
 * const key = await Idempotent.key({ userId: 7, order: ["book", "pen"] }); // Result<string, IdempotentError>
 * ```
 */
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
