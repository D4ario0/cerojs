/**
 * Sign with a private key, so that anyone with the public key can check who signed a message and that it is
 * unchanged.
 *
 * With a shared key, a person who can check a message can also forge one. With `Signature`, a person with the
 * public key cannot forge a message, so you can put the public key in a web page. When both sides trust each
 * other, `Mac` is simpler and faster.
 *
 * Ed25519 is the default. Use another algorithm only when a system requires it:
 *
 * - ECDSA: P-256 with SHA-256, P-384 with SHA-384, or P-521 with SHA-512.
 * - RSA-PSS with SHA-256.
 * - RSASSA-PKCS1-v1_5 with the hash of the key.
 *
 * `verify` returns a boolean. It returns `false` for a wrong signature, and also for a key that it cannot use.
 * So an `if` never accepts a message by mistake.
 *
 * @example
 * ```ts
 * import { KeyFormat, Signature } from "cerojs/crypto";
 *
 * const keys = yield* Signature.generateKey();
 * const signature = yield* Signature.sign("hello", keys.privateKey);
 * await Signature.verify("hello", signature, keys.publicKey); // true
 *
 * // With a key from somewhere else
 * const algorithm = { name: "RSASSA-PKCS1-v1_5", hash: "SHA-256" };
 * const key = yield* KeyFormat.decode(pem, "pem", { algorithm, usages: ["sign"] }); // InvalidKey
 * ```
 * @module
 */

import {
  bytes,
  check,
  checkCurve,
  checkKey,
  CURVES,
  curveParams,
  fitsKey,
  input,
  rsa,
  run,
  type Curve,
} from "../_internal/crypto.ts";
import { Result, type AsyncResult } from "../result.ts";
import type { CryptoError } from "./errors.ts";
import * as WebCrypto from "./web-crypto.ts";
import type { KeyOptions } from "./web-crypto.ts";

/** Use `"Ed25519"` for anything new. Use the other algorithms when a system requires them. */
export type Algorithm = "Ed25519" | "ECDSA" | "RSA-PSS" | "RSASSA-PKCS1-v1_5";

/** The options of `generateKey`: the curve, and whether you can export the private key. */
export interface Options extends KeyOptions {
  /** For ECDSA. P-256 by default. */
  readonly curve?: Curve;
}

/**
 * Make a key pair. RSA keys have 3072 bits and use SHA-256. A `curve` with an algorithm other than ECDSA is a
 * `CryptoError`.
 */
export const generateKey = (
  algorithm: Algorithm = "Ed25519",
  options: Options = {},
): AsyncResult<CryptoKeyPair, CryptoError> =>
  Result.gen(async function* () {
    const operation = "Signature.generateKey";
    yield* check(
      ["Ed25519", "ECDSA", "RSA-PSS", "RSASSA-PKCS1-v1_5"].includes(algorithm),
      operation,
      `a signature algorithm, got ${algorithm}`,
    );
    const curve = yield* curveParams(operation, algorithm, algorithm === "ECDSA", options.curve);
    const params = algorithm === "Ed25519" || algorithm === "ECDSA" ? curve : rsa(algorithm);
    const { subtle } = yield* WebCrypto.get(options.provider);
    return yield* run(
      operation,
      () =>
        subtle.generateKey(params, options.extractable ?? false, [
          "sign",
          "verify",
        ]) as Promise<CryptoKeyPair>,
    );
  });

type Scheme = { name: string; hash?: string; saltLength?: number };

const scheme = (operation: string, key: CryptoKey): Result<Scheme, CryptoError> =>
  Result.gen(function* () {
    yield* checkKey(operation, key, "Ed25519", "ECDSA", "RSA-PSS", "RSASSA-PKCS1-v1_5");
    const { name, namedCurve, hash } = key.algorithm as KeyAlgorithm &
      Partial<EcKeyAlgorithm & RsaHashedKeyAlgorithm>;
    if (name === "ECDSA")
      return { name, hash: CURVES[yield* checkCurve(operation, namedCurve!)].hash };
    if (name !== "RSA-PSS") return { name };
    yield* check(
      hash?.name === "SHA-256",
      operation,
      `an RSA-PSS key with SHA-256, got ${hash?.name}`,
    );
    return { name, saltLength: 32 };
  });

/**
 * Sign bytes, or the UTF-8 bytes of a string. An ECDSA signature is `r` followed by `s`, not DER. A public key,
 * or a key that cannot sign, is a `CryptoError`.
 */
export const sign = (
  data: string | Uint8Array,
  privateKey: CryptoKey,
  provider?: Crypto,
): AsyncResult<Uint8Array<ArrayBuffer>, CryptoError> =>
  Result.gen(async function* () {
    const params = yield* scheme("Signature.sign", privateKey);
    const { subtle } = yield* WebCrypto.get(provider);
    return bytes(yield* run("Signature.sign", () => subtle.sign(params, privateKey, input(data))));
  });

/**
 * Whether the private key that matches `publicKey` signed this message. `false` also for a malformed signature,
 * and for a key that cannot verify.
 */
export async function verify(
  data: string | Uint8Array,
  signature: Uint8Array,
  publicKey: CryptoKey,
  provider?: Crypto,
): Promise<boolean> {
  // workerd refuses an Ed25519 signature of another length, where the others answer false. Here both are false.
  const valid = await Result.gen(async function* () {
    const params = yield* scheme("Signature.verify", publicKey);
    if (!fitsKey(publicKey, signature)) return false;
    const { subtle } = yield* WebCrypto.get(provider);
    return yield* run("Signature.verify", () =>
      subtle.verify(params, publicKey, input(signature), input(data)),
    );
  });
  return valid.ok && valid.value;
}
