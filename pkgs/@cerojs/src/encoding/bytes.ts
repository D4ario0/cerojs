/**
 * What `Uint8Array` does not do itself: join, compare and search byte sequences, and read a `Blob`.
 *
 * Two arrays with the same bytes are not `===`, and no method tells you that they match. For secrets even the
 * obvious loop is wrong: it stops at the first difference, so the time it takes says how much was right.
 * `equalsConstantTime` looks at every byte.
 *
 * For a copy of a range use the native `slice`, and `subarray` to share its memory.
 *
 * @example
 * ```ts
 * import { Bytes, Utf8 } from "cerojs/encoding";
 *
 * const message = Bytes.concat([Utf8.encode("id="), Utf8.encode("42")]);
 * Bytes.startsWith(message, Utf8.encode("id=")); // true
 * Bytes.indexOf(message, Utf8.encode("42")); // 3
 * ```
 * @module
 */

import { encodeHex } from "../_internal/codec.ts";
import { Result, type AsyncResult } from "../result.ts";
import { TaggedError } from "../tagged-error.ts";

/** The host could not read the blob, for example a `File` that was changed after it was picked. */
export class BlobReadError
  extends /* @__PURE__ */ TaggedError("BlobReadError")<{
    cause: unknown;
    message: string;
  }> {}

/**
 * Read a whole `Blob`, `File`, or anything with their `arrayBuffer()`, such as an R2 object or a
 * `Response`. For text, pass the bytes to `Utf8.decode`: `blob.text()` hides malformed UTF-8.
 */
export const fromBlob = (
  blob: Pick<Blob, "arrayBuffer">,
): AsyncResult<Uint8Array<ArrayBuffer>, BlobReadError> =>
  Result.try(
    async () => new Uint8Array(await blob.arrayBuffer()),
    (cause) => BlobReadError.make({ cause, message: "Could not read the blob" }),
  );

/** Join a list of byte arrays into a new one. */
export const concat = (parts: readonly Uint8Array[]): Uint8Array<ArrayBuffer> => {
  const out = new Uint8Array(parts.reduce((length, part) => length + part.length, 0));
  let at = 0;
  for (const part of parts) {
    out.set(part, at);
    at += part.length;
  }
  return out;
};

/**
 * Whether both have the same bytes. It stops at the first difference, which reveals how much matched:
 * for signatures, tokens and digests use {@link equalsConstantTime}.
 */
export const equals = (a: Uint8Array, b: Uint8Array): boolean =>
  a.length === b.length && matchesAt(a, b, 0);

/**
 * Whether both have the same bytes, looking at every byte wherever they differ, so the time taken does
 * not help guess a secret. The length is not hidden. JavaScript cannot fully guarantee constant time:
 * to check a MAC, prefer `crypto.subtle.verify`.
 */
export const equalsConstantTime = (a: Uint8Array, b: Uint8Array): boolean => {
  if (a.length !== b.length) return false;
  let difference = 0;
  for (let i = 0; i < a.length; i++) difference |= a[i]! ^ b[i]!;
  return difference === 0;
};

/** Order by byte value, for `sort`. A prefix comes before the longer array. */
export const compare = (a: Uint8Array, b: Uint8Array): -1 | 0 | 1 => {
  const shared = Math.min(a.length, b.length);
  for (let i = 0; i < shared; i++) {
    if (a[i] !== b[i]) return a[i]! < b[i]! ? -1 : 1;
  }
  return a.length === b.length ? 0 : a.length < b.length ? -1 : 1;
};

/** Whether `bytes` begins with `prefix`. An empty prefix always matches. */
export const startsWith = (bytes: Uint8Array, prefix: Uint8Array): boolean =>
  prefix.length <= bytes.length && matchesAt(bytes, prefix, 0);

/** Whether `bytes` ends with `suffix`. An empty suffix always matches. */
export const endsWith = (bytes: Uint8Array, suffix: Uint8Array): boolean =>
  suffix.length <= bytes.length && matchesAt(bytes, suffix, bytes.length - suffix.length);

/**
 * Where the sequence `needle` first appears, or `undefined`. The native `indexOf` finds one byte only.
 *
 * @param from - Where to start looking. Negative counts from the end.
 */
export const indexOf = (bytes: Uint8Array, needle: Uint8Array, from = 0): number | undefined => {
  const start = from < 0 ? Math.max(0, bytes.length + from) : Math.min(from, bytes.length);
  if (needle.length === 0) return start;
  const first = needle[0]!;
  const last = bytes.length - needle.length;
  // The native search skips to each candidate quickly; compare the rest only there.
  for (
    let i = bytes.indexOf(first, start);
    i !== -1 && i <= last;
    i = bytes.indexOf(first, i + 1)
  ) {
    if (matchesAt(bytes, needle, i)) return i;
  }
  return undefined;
};

/** Read the bytes as one unsigned big-endian integer. No bytes is `0n`. */
export const toBigInt = (bytes: Uint8Array): bigint =>
  bytes.length === 0 ? 0n : BigInt(`0x${encodeHex(bytes)}`);

function matchesAt(bytes: Uint8Array, part: Uint8Array, at: number): boolean {
  for (let i = 0; i < part.length; i++) if (bytes[at + i] !== part[i]) return false;
  return true;
}
