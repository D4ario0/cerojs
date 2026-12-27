/**
 * SHA-2 digests, and SHA-1 for formats that still ask for it.
 *
 * Two files with the same digest are the same file. That is enough to give an upload its name, skip one you
 * already have, or notice a change.
 *
 * A digest proves nothing about who made it: use `Mac` when both sides share a key, and `Signature` when they
 * do not. Do not store passwords with it: a digest is fast to guess.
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

/** The SHA-2 family. SHA-1 is apart, in {@link sha1}. */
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

/** The digest of bytes, or of the UTF-8 bytes of a string. */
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
 * A SHA-1 digest, for formats that require it, such as XML signatures and Git. Two inputs with the same
 * digest can be made on purpose, so do not choose it for anything new.
 */
export const sha1 = (
  data: string | Uint8Array,
  provider?: Crypto,
): AsyncResult<Uint8Array<ArrayBuffer>, CryptoError> => hash("Hash.sha1", "SHA-1", data, provider);
