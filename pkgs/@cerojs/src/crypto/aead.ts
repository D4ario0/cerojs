/**
 * Encryption with AES-GCM, which hides the data and detects any change to it.
 *
 * With older cipher modes, a person who cannot read your data can still change it. You then decrypt the changed
 * data and do not notice. With `Aead`, `decrypt` fails with a `DecryptionFailed` instead. Use `Aead` for data
 * that you store or send and read back later.
 *
 * Each `encrypt` picks a new random `iv` of 12 bytes. The `iv` is not secret: store it next to the ciphertext.
 * Change the key before you encrypt 4 billion messages with it, because a repeated `iv` reveals data.
 *
 * The option `additionalData` binds a ciphertext to a context, such as the id of its database row. Then nobody
 * can move the ciphertext to another row. `additionalData` is not encrypted, and `decrypt` fails without the
 * same value.
 *
 * @example
 * ```ts
 * import { Aead } from "cerojs/crypto";
 *
 * const key = yield* Aead.generateKey();
 * const sealed = yield* Aead.encrypt("hello", key, { additionalData: "user:1" });
 *
 * const bytes = yield* Aead.decrypt(sealed, key, { additionalData: "user:1" }); // or DecryptionFailed
 * ```
 * @module
 */

import {
  attempt,
  bytes as toBytes,
  checkKey,
  generateAes,
  input,
  run,
  type AesOptions,
} from "../_internal/crypto.ts";
import { Result, type AsyncResult } from "../result.ts";
import { DecryptionFailed, InvalidKey, type CryptoError } from "./errors.ts";
import * as WebCrypto from "./web-crypto.ts";
import type { KeyOptions } from "./web-crypto.ts";

/** What `decrypt` needs besides the key. The last 16 bytes of `ciphertext` are the authentication tag. */
export interface Sealed {
  readonly iv: Uint8Array;
  readonly ciphertext: Uint8Array;
}

/** The options of `encrypt` and `decrypt`. */
export interface Options {
  /** Data that the tag authenticates but `encrypt` does not encrypt. Empty by default. */
  readonly additionalData?: string | Uint8Array;
  readonly provider?: Crypto;
}

/** Make an AES-GCM key, of 256 bits by default. */
export const generateKey = (options: AesOptions = {}): AsyncResult<CryptoKey, CryptoError> =>
  generateAes("Aead.generateKey", "AES-GCM", ["encrypt", "decrypt"], options);

/**
 * Use 16, 24 or 32 random bytes as a key. Another length is an `InvalidKey`. Chrome has no AES-192, so do not
 * use 24 bytes there. To make a key from a password, first derive the bytes with `Kdf.pbkdf2`.
 */
export const key = (
  bytes: Uint8Array,
  options: KeyOptions = {},
): AsyncResult<CryptoKey, InvalidKey | CryptoError> =>
  Result.gen(async function* () {
    const { subtle } = yield* WebCrypto.get(options.provider);
    return yield* attempt(
      "Aead.key",
      () =>
        subtle.importKey("raw", input(bytes), "AES-GCM", options.extractable ?? false, [
          "encrypt",
          "decrypt",
        ]),
      (name, cause) =>
        name === "DataError"
          ? InvalidKey.make({
              message: `An AES key has 16, 24 or 32 bytes, got ${bytes.length}`,
              cause,
            })
          : undefined,
    );
  });

const parameters = (iv: Uint8Array, additionalData: string | Uint8Array = "") => ({
  name: "AES-GCM",
  iv: input(iv),
  tagLength: 128,
  additionalData: input(additionalData),
});

/**
 * Encrypt bytes, or the UTF-8 bytes of a string. Store the returned `iv` and `ciphertext`. The last 16 bytes of
 * `ciphertext` are the authentication tag. A key that cannot encrypt with AES-GCM is a `CryptoError`.
 */
export const encrypt = (
  data: string | Uint8Array,
  key: CryptoKey,
  options: Options = {},
): AsyncResult<{ iv: Uint8Array<ArrayBuffer>; ciphertext: Uint8Array<ArrayBuffer> }, CryptoError> =>
  Result.gen(async function* () {
    yield* checkKey("Aead.encrypt", key, "AES-GCM");
    const web = yield* WebCrypto.get(options.provider);
    const iv = new Uint8Array(12);
    const ciphertext = yield* run("Aead.encrypt", async () => {
      web.getRandomValues(iv);
      return web.subtle.encrypt(parameters(iv, options.additionalData), key, input(data));
    });
    return { iv, ciphertext: toBytes(ciphertext) };
  });

/**
 * Check and decrypt the output of `encrypt`. A `DecryptionFailed` means a wrong key, changed data, a different
 * `additionalData`, or an `iv` that is not 12 bytes. A key for another algorithm is a `CryptoError`.
 */
export const decrypt = /* @__PURE__ */ Result.fn("Aead.decrypt")(async function* (
  sealed: Sealed,
  key: CryptoKey,
  options: Options = {},
) {
  yield* checkKey(this.name, key, "AES-GCM");
  if (sealed.iv.length !== 12)
    return yield* DecryptionFailed.make({
      message: `The iv has 12 bytes, got ${sealed.iv.length}`,
    });
  const { subtle } = yield* WebCrypto.get(options.provider);
  const data = yield* attempt(
    this.name,
    async () =>
      subtle.decrypt(parameters(sealed.iv, options.additionalData), key, input(sealed.ciphertext)),
    (name, cause) =>
      name === "OperationError"
        ? DecryptionFailed.make({ message: "Wrong key, or the data was changed", cause })
        : undefined,
  );
  return toBytes(data);
});
