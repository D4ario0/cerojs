/**
 * Random bytes, numbers and ids that nobody can guess.
 *
 * The next numbers of `Math.random()` can be worked out from a few of the last, so a reset link made with it
 * can be guessed. For a token use `text`. It takes no length, an idea of Go, so you cannot make a weak one.
 *
 * `uuidV7` and `ulid` start with the time, so they sort by when they were made, which suits the primary key of
 * a table. They are not secrets: each one made in the same millisecond is the previous plus one.
 *
 * @example
 * ```ts
 * import { SecureRandom } from "cerojs/crypto";
 *
 * const apiKey = `sk_${SecureRandom.text()}`; // "sk_" and 26 letters and digits
 * const id = SecureRandom.uuidV7();
 * const die = SecureRandom.intBetween(1, 6); // Ok(4)
 * ```
 * @module
 */

import { check, checkInteger } from "../_internal/crypto.ts";
import { encodeHex } from "../_internal/codec.ts";
import { random } from "../_internal/random.ts";
import { uniformInt } from "../_internal/uniform-int.ts";
import { Result } from "../result.ts";
import { CryptoError } from "./errors.ts";

/** Random bytes, for a key, a salt or anything else that nobody may guess. */
export const randomBytes = (size: number): Result<Uint8Array<ArrayBuffer>, CryptoError> =>
  checkInteger("SecureRandom.randomBytes", "a size", size, 0, Number.MAX_SAFE_INTEGER).flatMap(() =>
    Result.try(
      () => random(size),
      (cause) =>
        CryptoError.make({
          operation: "SecureRandom.randomBytes",
          message: `SecureRandom.randomBytes: could not make ${size} bytes`,
          cause,
        }),
    ),
  );

const BASE32 = "ABCDEFGHIJKLMNOPQRSTUVWXYZ234567";

/**
 * A secret as text, for tokens, API keys and invites: 26 characters of `A-Z` and `2-7`, with 130 random
 * bits. It needs no escaping in a URL or a file name.
 */
export const text = (): string => Array.from(random(26), (byte) => BASE32[byte & 31]).join("");

/** Random 32-bit numbers, asked for in batches. */
function words(size: number) {
  const buffer = new Uint32Array(size);
  let index = size;
  return () => {
    if (index === size) {
      globalThis.crypto.getRandomValues(buffer);
      index = 0;
    }
    return buffer[index++]!;
  };
}

/** An integer from `min` to `max`, all equally likely. `halfOpen` leaves `max` out, as for an index. */
export function intBetween(
  min: number,
  max: number,
  options: { readonly halfOpen?: boolean } = {},
): Result<number, CryptoError> {
  const high = options.halfOpen ? max - 1 : max;
  return check(
    Number.isSafeInteger(min) && Number.isSafeInteger(max) && min <= high,
    "SecureRandom.intBetween",
    `integers with at least one between them, got ${min} and ${max}`,
  ).map(() => uniformInt(words(2), min, high));
}

/** A copy in random order. */
export function shuffle<T>(items: Iterable<T>): T[] {
  const copy = Array.from(items);
  if (copy.length < 2) return copy;
  const word = words(Math.min(copy.length, 256));
  for (let i = copy.length - 1; i > 0; i--) {
    const j = uniformInt(word, 0, i);
    [copy[i], copy[j]] = [copy[j]!, copy[i]!];
  }
  return copy;
}

const hyphens = (hex: string) => hex.replace(/^(.{8})(.{4})(.{4})(.{4})/, "$1-$2-$3-$4-");

/** A random UUID. */
export function uuidV4(): string {
  // Not `randomUUID`, which a page served over HTTP does not have.
  const bytes = random(16);
  bytes[6] = (bytes[6]! & 0x0f) | 0x40;
  bytes[8] = (bytes[8]! & 0x3f) | 0x80;
  return hyphens(encodeHex(bytes));
}

/**
 * Ids of 48 bits of time and `bits` more, that never go down within an isolate: while the clock does not
 * advance, as during a request in Workers, or goes back, the last one is increased by one.
 */
function ordered(bits: bigint, encode: (time: bigint, suffix: bigint) => string): () => string {
  const mask = (1n << bits) - 1n;
  let last = -1;
  let suffix = mask;
  return () => {
    const now = Date.now();
    if (now <= last && suffix < mask) {
      suffix++;
    } else {
      last = Math.max(now, last + 1);
      suffix = BigInt(`0x${encodeHex(random(10))}`) & mask;
    }
    return encode(BigInt(last), suffix);
  };
}

/** A UUID that sorts by the time it was made. */
export const uuidV7: () => string = /* @__PURE__ */ ordered(74n, (time, suffix) => {
  const id =
    (time << 80n) |
    (7n << 76n) |
    ((suffix >> 62n) << 64n) |
    (2n << 62n) |
    (suffix & ((1n << 62n) - 1n));
  return hyphens(id.toString(16).padStart(32, "0"));
});

const ALPHABET = "0123456789ABCDEFGHJKMNPQRSTVWXYZ";

/** A ULID: 26 characters that sort by the time it was made. */
export const ulid: () => string = /* @__PURE__ */ ordered(80n, (time, suffix) => {
  let id = (time << 80n) | suffix;
  let text = "";
  for (let i = 0; i < 26; i++, id >>= 5n) text = ALPHABET[Number(id & 31n)] + text;
  return text;
});
