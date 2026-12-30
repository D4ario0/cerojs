/**
 * AES-CBC and AES-CTR, for protocols and files that require them.
 *
 * These modes do not detect changes to the data. For your own data, use `Aead`. If you must use `Cipher`,
 * authenticate the `iv` and the ciphertext with `Mac`. Verify the tag before you decrypt.
 *
 * @example
 * ```ts
 * import { Cipher, SecureRandom } from "cerojs/crypto";
 *
 * const key = yield* Cipher.generateKey("AES-CBC");
 * const iv = yield* SecureRandom.randomBytes(16);
 * const ciphertext = yield* Cipher.encrypt("hello", key, { iv });
 * const bytes = yield* Cipher.decrypt(ciphertext, key, { iv }); // or DecryptionFailed
 * ```
 * @module
 */

import {
  attempt,
  bytes,
  check,
  checkInteger,
  checkKey,
  generateAes,
  input,
  run,
  type AesOptions,
} from "../_internal/crypto.ts";
import { Result, type AsyncResult } from "../result.ts";
import { DecryptionFailed, type CryptoError } from "./errors.ts";
import * as WebCrypto from "./web-crypto.ts";

/**
 * The two modes. CBC pads the data to whole blocks of 16 bytes. CTR does not, so a CTR ciphertext has the same
 * length as the data.
 */
export type Algorithm = "AES-CTR" | "AES-CBC";

/** The options of `encrypt` and `decrypt`. */
export interface Options {
  /**
   * 16 bytes, the same for `encrypt` and `decrypt`. For CBC, use new random bytes for each message. For CTR,
   * never use a counter block twice with the same key.
   */
  readonly iv: Uint8Array;
  /**
   * For CTR only: the number of bits at the end of `iv` that form the block counter, from 1 to 128. 64 by
   * default.
   */
  readonly counterLength?: number;
  readonly provider?: Crypto;
}

/** Make a key for the mode `algorithm`, of 256 bits by default. */
export const generateKey = (
  algorithm: Algorithm,
  options: AesOptions = {},
): AsyncResult<CryptoKey, CryptoError> =>
  Result.gen(async function* () {
    const operation = "Cipher.generateKey";
    yield* check(
      algorithm === "AES-CTR" || algorithm === "AES-CBC",
      operation,
      `AES-CTR or AES-CBC, got ${algorithm}`,
    );
    return yield* generateAes(operation, algorithm, ["encrypt", "decrypt"], options);
  });

type Parameters = { name: string; iv: Uint8Array<ArrayBuffer> } | AesCtrParams;

const parameters = (
  operation: string,
  key: CryptoKey,
  { iv, counterLength = 64 }: Options,
): Result<Parameters, CryptoError> =>
  Result.gen(function* () {
    yield* checkKey(operation, key, "AES-CBC", "AES-CTR");
    yield* checkInteger(operation, "a counterLength", counterLength, 1, 128);
    const { name } = key.algorithm;
    return name === "AES-CBC"
      ? { name, iv: input(iv) }
      : { name, counter: input(iv), length: counterLength };
  });

/**
 * Encrypt with the mode of the key. CBC adds PKCS#7 padding. The result contains no tag and no `iv`, so keep
 * the `iv`, and authenticate the `iv` and the result. An `iv` that is not 16 bytes, or a key for another
 * algorithm, is a `CryptoError`.
 */
export const encrypt = (
  data: string | Uint8Array,
  key: CryptoKey,
  options: Options,
): AsyncResult<Uint8Array<ArrayBuffer>, CryptoError> =>
  Result.gen(async function* () {
    const operation = "Cipher.encrypt";
    const params = yield* parameters(operation, key, options);
    yield* check(
      options.iv.length === 16,
      operation,
      `an iv of 16 bytes, got ${options.iv.length}`,
    );
    const { subtle } = yield* WebCrypto.get(options.provider);
    return bytes(yield* run(operation, () => subtle.encrypt(params, key, input(data))));
  });

/**
 * Decrypt with the mode of the key. A successful result does not prove that the data is the original. CTR never
 * detects a change. CBC detects a change only when the change breaks the padding. Verify a `Mac` first.
 *
 * A `DecryptionFailed` means that CBC padding or ciphertext length is wrong, or that the `iv` is not 16 bytes.
 * A wrong key can also give an `Ok` with random bytes.
 */
export const decrypt = /* @__PURE__ */ Result.fn("Cipher.decrypt")(async function* (
  data: Uint8Array,
  key: CryptoKey,
  options: Options,
) {
  const params = yield* parameters(this.name, key, options);
  if (options.iv.length !== 16)
    return yield* DecryptionFailed.make({
      message: `The iv has 16 bytes, got ${options.iv.length}`,
    });
  const { subtle } = yield* WebCrypto.get(options.provider);
  const plain = yield* attempt(
    this.name,
    () => subtle.decrypt(params, key, input(data)),
    (name, cause) =>
      name === "OperationError"
        ? DecryptionFailed.make({ message: "Wrong key, or the data was changed", cause })
        : undefined,
  );
  return bytes(plain);
});
