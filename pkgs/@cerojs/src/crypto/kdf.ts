/**
 * Derive the bytes of a key.
 *
 * One secret in the environment ends up signing sessions, encrypting exports and checking links, and when one
 * of them leaks it, all are lost. Derive a key for each purpose from it instead.
 *
 * `hkdf` starts from a secret that is already random, such as a master key or the result of `KeyAgreement`.
 * `pbkdf2` starts from a password, and is slow on purpose.
 *
 * @example
 * ```ts
 * import { Kdf } from "cerojs/crypto";
 *
 * // One key for each purpose, from one master secret
 * const sessions = yield* Kdf.hkdf(master, { salt, info: "sessions/v1" });
 * const exports = yield* Kdf.hkdf(master, { salt, info: "exports/v1" });
 *
 * const fromPassword = yield* Kdf.pbkdf2(password, { salt, iterations: 600_000 });
 * ```
 * @module
 */

import {
  bytes,
  checkHash,
  checkInteger,
  input,
  reveal,
  run,
  type HashAlgorithm,
} from "../_internal/crypto.ts";
import type { Redacted } from "../logging/redacted.ts";
import { Result, type AsyncResult } from "../result.ts";
import type { CryptoError } from "./errors.ts";
import * as WebCrypto from "./web-crypto.ts";

/** What both functions take. */
export interface Options {
  readonly salt: Uint8Array;
  /** SHA-256 by default. */
  readonly hash?: HashAlgorithm;
  /** How many bytes to derive. 32 by default. */
  readonly length?: number;
  readonly provider?: Crypto;
}

const derive = (
  operation: string,
  name: "HKDF" | "PBKDF2",
  secret: string | Uint8Array,
  max: number,
  { salt, hash = "SHA-256", length = 32, provider }: Options,
  extra: object,
): AsyncResult<Uint8Array<ArrayBuffer>, CryptoError> =>
  Result.gen(async function* () {
    yield* checkHash(operation, hash);
    yield* checkInteger(operation, "a length", length, 1, max);
    const { subtle } = yield* WebCrypto.get(provider);
    return bytes(
      yield* run(operation, async () => {
        const key = await subtle.importKey("raw", input(secret), name, false, ["deriveBits"]);
        return subtle.deriveBits({ name, hash, salt: input(salt), ...extra }, key, length * 8);
      }),
    );
  });

/**
 * Derive bytes from a random secret. Another `info` gives unrelated bytes. HKDF gives at most 255 times
 * the size of the hash: 8,160 bytes with SHA-256.
 */
export function hkdf(
  secret: Uint8Array,
  options: Options & { readonly info: string | Uint8Array },
): AsyncResult<Uint8Array<ArrayBuffer>, CryptoError> {
  const size = Number((options.hash ?? "SHA-256").slice(4)) / 8;
  return derive("Kdf.hkdf", "HKDF", secret, 255 * size, options, { info: input(options.info) });
}

/**
 * Derive bytes from a password, plain or `Redacted`.
 *
 * On Cloudflare Workers more than 100,000 iterations may be a `CryptoError`: it is the default limit of workerd.
 * Miniflare does not apply it, so try it on a deployed Worker.
 */
export const pbkdf2 = (
  password: string | Uint8Array | Redacted<string> | Redacted<Uint8Array>,
  options: Options & { readonly iterations: number },
): AsyncResult<Uint8Array<ArrayBuffer>, CryptoError> =>
  Result.gen(async function* () {
    const { iterations } = options;
    yield* checkInteger("Kdf.pbkdf2", "iterations", iterations, 1, 0x7fffffff);
    const secret = reveal<string | Uint8Array>(password);
    return yield* derive("Kdf.pbkdf2", "PBKDF2", secret, 0x1fffffff, options, { iterations });
  });
