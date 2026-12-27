/**
 * Encryption with AES-GCM, which hides the data and detects any change to it.
 *
 * Hiding is only half of it. With older modes, someone who cannot read your data can still change it, and you
 * decrypt the change without noticing. Here that is a `DecryptionFailed`. Use it for what you store or send
 * and read back later.
 *
 * Each `encrypt` picks a new `iv`, which is not secret: store it next to the ciphertext. `additionalData` ties
 * a ciphertext to its place, such as the id of its row, so nobody can move it to another one. It is not
 * encrypted, and `decrypt` fails without the same value.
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

/** What `decrypt` needs besides the key. The ciphertext ends with a tag of 16 bytes. */
export interface Sealed {
  readonly iv: Uint8Array;
  readonly ciphertext: Uint8Array;
}

/** What to tie the ciphertext to. */
export interface Options {
  /** Authenticated and not encrypted. */
  readonly additionalData?: string | Uint8Array;
  readonly provider?: Crypto;
}

/** Make a key, of 256 bits by default. */
export const generateKey = (options: AesOptions = {}): AsyncResult<CryptoKey, CryptoError> =>
  generateAes("Aead.generateKey", "AES-GCM", ["encrypt", "decrypt"], options);

/** Use 16, 24 or 32 random bytes as a key. For a password, derive them first with `Kdf.pbkdf2`. */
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

/** Encrypt bytes, or the UTF-8 bytes of a string. */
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

/** Check and decrypt what `encrypt` made. */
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
