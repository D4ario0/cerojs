/**
 * Encrypt a key with another key, to store the key or send it.
 *
 * For example, each customer has a data key. You store the data keys in the database, encrypted (wrapped) with
 * a wrapping key that is not in the database. With AES-KW, the same key wraps and unwraps. With RSA-OAEP, the
 * public key wraps and the private key unwraps.
 *
 * The key that you wrap must be `extractable`. The wrapping key does not need to be. AES-KW only wraps a
 * multiple of 8 bytes. A `raw` AES key is such a multiple, but `jwk` and `pkcs8` often are not. RSA-OAEP only
 * wraps small keys: at most 318 bytes with the pair from `generateKeyPair`.
 *
 * @example
 * ```ts
 * import { Aead, KeyWrap } from "cerojs/crypto";
 *
 * const wrapping = yield* KeyWrap.generateKey();
 * const key = yield* Aead.generateKey({ extractable: true });
 * const wrapped = yield* KeyWrap.wrap(key, wrapping);
 *
 * const same = yield* KeyWrap.unwrap(wrapped, wrapping, { algorithm: "AES-GCM", usages: ["decrypt"] }); // or UnwrapFailed
 * ```
 * @module
 */

import {
  bytes as toBytes,
  check,
  checkKey,
  generateAes,
  input,
  rsa,
  run,
  type AesOptions,
} from "../_internal/crypto.ts";
import { Result, type AsyncResult } from "../result.ts";
import { CryptoError, UnwrapFailed } from "./errors.ts";
import type { Format, ImportOptions } from "./key-format.ts";
import * as WebCrypto from "./web-crypto.ts";
import type { KeyOptions } from "./web-crypto.ts";

/** The formats in which you can wrap a key. Unwrap with the same format that you used to wrap. */
export type WrapFormat = Exclude<Format, "pem">;

/** Make an AES-KW key, of 256 bits by default. */
export const generateKey = (options: AesOptions = {}): AsyncResult<CryptoKey, CryptoError> =>
  generateAes("KeyWrap.generateKey", "AES-KW", ["wrapKey", "unwrapKey"], options);

/** Make an RSA-OAEP key pair, of 3072 bits and with SHA-256. */
export const generateKeyPair = (
  options: KeyOptions = {},
): AsyncResult<CryptoKeyPair, CryptoError> =>
  Result.gen(async function* () {
    const { subtle } = yield* WebCrypto.get(options.provider);
    return yield* run(
      "KeyWrap.generateKeyPair",
      () =>
        subtle.generateKey(rsa("RSA-OAEP"), options.extractable ?? false, [
          "wrapKey",
          "unwrapKey",
        ]) as Promise<CryptoKeyPair>,
    );
  });

const scheme = (operation: string, key: CryptoKey): Result<string, CryptoError> =>
  Result.gen(function* () {
    yield* checkKey(operation, key, "AES-KW", "RSA-OAEP");
    const hash = (key.algorithm as Partial<RsaHashedKeyAlgorithm>).hash?.name;
    yield* check(
      key.algorithm.name === "AES-KW" || hash === "SHA-256",
      operation,
      `an RSA-OAEP key with SHA-256, got ${hash}`,
    );
    return key.algorithm.name;
  });

/**
 * Wrap a key. Use `raw` for symmetric keys, and `pkcs8` or `jwk` for private keys. A key that is not
 * extractable, or a key size that the wrapping key cannot wrap, is a `CryptoError`.
 */
export const wrap = (
  key: CryptoKey,
  wrappingKey: CryptoKey,
  format: WrapFormat = "raw",
  provider?: Crypto,
): AsyncResult<Uint8Array<ArrayBuffer>, CryptoError> =>
  Result.gen(async function* () {
    const name = yield* scheme("KeyWrap.wrap", wrappingKey);
    yield* check(key.extractable, "KeyWrap.wrap", "a key made with extractable: true");
    const { subtle } = yield* WebCrypto.get(provider);
    return toBytes(
      yield* run("KeyWrap.wrap", () => subtle.wrapKey(format, key, wrappingKey, name)),
    );
  });

/**
 * Unwrap a key. Give the format that `wrap` used (`raw` by default), the algorithm and the usages of the key.
 * You cannot export the key unless you pass `extractable: true`.
 *
 * A wrong wrapping key, changed bytes or a key of another type are an `UnwrapFailed`. A wrapping key for
 * another algorithm is a `CryptoError`. Usages that do not fit are a `CryptoError`, except with `jwk`, where
 * they are an `UnwrapFailed`.
 */
export const unwrap = /* @__PURE__ */ Result.fn("KeyWrap.unwrap")(async function* (
  bytes: Uint8Array,
  wrappingKey: CryptoKey,
  options: ImportOptions & { readonly format?: WrapFormat },
) {
  const { algorithm, usages, extractable = false, format = "raw", provider } = options;
  const operation = this.name;
  const name = yield* scheme(operation, wrappingKey);
  const { subtle } = yield* WebCrypto.get(provider);
  return yield* Result.try(
    async () =>
      subtle.unwrapKey(format, input(bytes), wrappingKey, name, algorithm, extractable, [
        ...usages,
      ]),
    (cause: unknown) => {
      const error = (cause as { name?: string } | undefined)?.name;
      return error === "OperationError" ||
        error === "DataError" ||
        (format === "jwk" && (error === "SyntaxError" || error === "TypeError"))
        ? UnwrapFailed.make({ message: `Could not unwrap a ${format} key` })
        : // Without the cause, which can quote the unwrapped key.
          CryptoError.make({ operation, message: `${operation}: Web Crypto refused the call` });
    },
  );
});
