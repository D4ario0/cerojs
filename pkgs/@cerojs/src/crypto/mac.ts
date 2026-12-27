/**
 * HMAC over SHA-2: proves that a message comes from someone with the same key and was not changed, as in a
 * webhook or a signed cookie.
 *
 * Check a tag with `verify` and never with `===`, whose timing helps to guess it. And verify the exact bytes
 * you received: JSON that was parsed and written again is another message.
 *
 * `verify` is a boolean, and also `false` for a key it cannot use, so that an `if` never lets a message in by
 * mistake.
 *
 * When the two sides do not share a key, use `Signature`. For webhooks in the standard format there is
 * `cerojs/webhook`.
 *
 * @example
 * ```ts
 * import { Mac } from "cerojs/crypto";
 * import { Hex, Utf8 } from "cerojs/encoding";
 *
 * const checkWebhook = Result.fn("checkWebhook")(async function* (request: Request) {
 *   const key = yield* Mac.key(Utf8.encode(env.WEBHOOK_SECRET));
 *   const tag = yield* Hex.decode(request.headers.get("x-signature") ?? "");
 *   return await Mac.verify(await request.text(), tag, key); // boolean
 * });
 * ```
 * @module
 */

import {
  attempt,
  bytes,
  checkHash,
  checkKey,
  input,
  run,
  type HashAlgorithm,
} from "../_internal/crypto.ts";
import { Result, type AsyncResult } from "../result.ts";
import { InvalidKey, type CryptoError } from "./errors.ts";
import * as WebCrypto from "./web-crypto.ts";

/** The hash inside the HMAC. */
export type Algorithm = HashAlgorithm;

const checkMacKey = (operation: string, key: CryptoKey): Result<void, CryptoError> =>
  checkKey(operation, key, "HMAC").flatMap(() =>
    checkHash(operation, (key.algorithm as HmacKeyAlgorithm).hash.name),
  );

/** Make a key that cannot be exported. */
export const generateKey = (
  algorithm: Algorithm = "SHA-256",
  provider?: Crypto,
): AsyncResult<CryptoKey, CryptoError> =>
  Result.gen(async function* () {
    const operation = "Mac.generateKey";
    yield* checkHash(operation, algorithm);
    const { subtle } = yield* WebCrypto.get(provider);
    return yield* run(
      operation,
      () =>
        subtle.generateKey({ name: "HMAC", hash: algorithm }, false, [
          "sign",
          "verify",
        ]) as Promise<CryptoKey>,
    );
  });

/** Use the bytes of a secret as a key. No bytes is an `InvalidKey`. */
export const key = /* @__PURE__ */ Result.fn("Mac.key")(async function* (
  secret: Uint8Array,
  algorithm: Algorithm = "SHA-256",
  provider?: Crypto,
) {
  yield* checkHash(this.name, algorithm);
  if (secret.length === 0) return yield* InvalidKey.make({ message: "The HMAC key is empty" });
  const { subtle } = yield* WebCrypto.get(provider);
  return yield* attempt(
    this.name,
    () =>
      subtle.importKey("raw", input(secret), { name: "HMAC", hash: algorithm }, false, [
        "sign",
        "verify",
      ]),
    (name, cause) =>
      name === "DataError"
        ? InvalidKey.make({ message: "Not a valid HMAC key", cause })
        : undefined,
  );
});

/** The tag of a message, with the hash of the key. */
export const sign = (
  data: string | Uint8Array,
  key: CryptoKey,
  provider?: Crypto,
): AsyncResult<Uint8Array<ArrayBuffer>, CryptoError> =>
  Result.gen(async function* () {
    yield* checkMacKey("Mac.sign", key);
    const { subtle } = yield* WebCrypto.get(provider);
    return bytes(yield* run("Mac.sign", () => subtle.sign("HMAC", key, input(data))));
  });

/** Whether `tag` is the tag of this message, compared in constant time. `false` if the key cannot verify. */
export async function verify(
  data: string | Uint8Array,
  tag: Uint8Array,
  key: CryptoKey,
  provider?: Crypto,
): Promise<boolean> {
  const valid = await Result.gen(async function* () {
    yield* checkMacKey("Mac.verify", key);
    const { subtle } = yield* WebCrypto.get(provider);
    return yield* run("Mac.verify", () => subtle.verify("HMAC", key, input(tag), input(data)));
  });
  return valid.ok && valid.value;
}
