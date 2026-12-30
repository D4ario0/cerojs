/**
 * SHA-2 digests, and SHA-1 for formats that still require it.
 *
 * You can treat two files with the same SHA-256 digest as the same file. So you can use the digest to name an
 * upload, to skip a file that you already have, or to detect a change.
 *
 * A digest does not prove who made the data. Use `Mac` when both sides share a key, and `Signature` when they
 * do not. Do not store passwords as digests: an attacker can try guesses very fast.
 *
 * @example
 * ```ts
 * import { Hash } from "cerojs/crypto";
 * import { Hex } from "cerojs/encoding";
 *
 * Hex.encode(yield* Hash.digest("abc")); // "ba7816bf..."
 * yield* Hash.digest(bytes, "SHA-512");
 * ```
 * @module
 */

import { bytes, checkHash, input, run, type HashAlgorithm } from "../_internal/crypto.ts";
import { Result, type AsyncResult } from "../result.ts";
import type { CryptoError } from "./errors.ts";
import * as WebCrypto from "./web-crypto.ts";

/** The SHA-2 digests. For SHA-1, use {@link sha1}. */
export type Algorithm = HashAlgorithm;

const hash = (
  operation: string,
  algorithm: string,
  data: string | Uint8Array,
  provider: Crypto | undefined,
): AsyncResult<Uint8Array<ArrayBuffer>, CryptoError> =>
  Result.gen(async function* () {
    const { subtle } = yield* WebCrypto.get(provider);
    return bytes(yield* run(operation, () => subtle.digest(algorithm, input(data))));
  });

/** The SHA-2 digest of bytes, or of the UTF-8 bytes of a string. SHA-256 by default. */
export const digest = (
  data: string | Uint8Array,
  algorithm: Algorithm = "SHA-256",
  provider?: Crypto,
): AsyncResult<Uint8Array<ArrayBuffer>, CryptoError> =>
  Result.gen(async function* () {
    yield* checkHash("Hash.digest", algorithm);
    return yield* hash("Hash.digest", algorithm, data, provider);
  });

/**
 * A SHA-1 digest, for formats that require it, such as XML signatures and Git. An attacker can make two inputs
 * with the same SHA-1 digest, so do not use SHA-1 for anything new.
 */
export const sha1 = (
  data: string | Uint8Array,
  provider?: Crypto,
): AsyncResult<Uint8Array<ArrayBuffer>, CryptoError> => hash("Hash.sha1", "SHA-1", data, provider);
