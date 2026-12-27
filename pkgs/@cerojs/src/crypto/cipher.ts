/**
 * AES-CBC and AES-CTR, for protocols and files that ask for them.
 *
 * They do not detect changes, so for anything of your own use `Aead`. Authenticate the `iv` and the
 * ciphertext, with `Mac`, and verify that before you decrypt.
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

/** The two modes. CBC works in blocks and CTR does not, so its ciphertext is as long as the data. */
export type Algorithm = "AES-CTR" | "AES-CBC";

/** The `iv` that both sides need. */
export interface Options {
  /** 16 bytes: random ones for CBC, and for CTR a first counter never used before with the key. */
  readonly iv: Uint8Array;
  /** How many bits at the end of `iv` count the blocks in CTR, from 1 to 128. 64 by default. */
  readonly counterLength?: number;
  readonly provider?: Crypto;
}

/** Make a key for one mode, of 256 bits by default. */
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

/** Encrypt with the mode of the key. CBC adds PKCS#7 padding. */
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
 * Decrypt with the mode of the key. Success does not prove that the data is the original: CTR never
 * notices a change, and CBC only when it breaks the padding.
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
