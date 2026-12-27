/**
 * Encrypt a key with another key, to store it or send it.
 *
 * For when each customer has a key of their own: keep them all in the database, wrapped with one that is not
 * there. With AES-KW both sides share the wrapping key. With RSA-OAEP you wrap with the public key and unwrap
 * with the private one.
 *
 * The key to wrap must be `extractable`, and the wrapping key does not need to be. AES-KW only takes a
 * multiple of 8 bytes, which `raw` keys are, and `jwk` and `pkcs8` often are not. RSA-OAEP only takes small
 * keys, up to 318 bytes with the pair that `generateKeyPair` makes.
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

/** The formats a key can be wrapped in. Unwrap it with the same one. */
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

/** Wrap a key. `raw` is for symmetric keys, `pkcs8` and `jwk` for private ones. */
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

/** Unwrap a key, with the format it was wrapped in and what it is for. */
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
