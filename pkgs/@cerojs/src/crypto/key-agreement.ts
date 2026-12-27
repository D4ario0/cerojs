/**
 * Two sides get the same secret by exchanging only public keys, with X25519 or ECDH.
 *
 * So they can talk in private without having met, and whoever saw the keys go by has nothing. The secret is
 * not a key yet: pass it through `Kdf.hkdf`.
 *
 * Nothing here proves who sent a public key, so check that some other way, for example with `Signature`.
 *
 * @example
 * ```ts
 * import { Aead, Kdf, KeyAgreement } from "cerojs/crypto";
 *
 * const mine = yield* KeyAgreement.generateKey();
 * // Send mine.publicKey, receive theirs
 * const secret = yield* KeyAgreement.derive(mine.privateKey, theirs); // InvalidKey
 * const key = yield* Aead.key(yield* Kdf.hkdf(secret, { salt, info: "chat/v1" }));
 * ```
 * @module
 */

import {
  attempt,
  bytes,
  check,
  checkCurve,
  checkKey,
  CURVES,
  curveParams,
  run,
  type Curve,
} from "../_internal/crypto.ts";
import { Result, type AsyncResult } from "../result.ts";
import { InvalidKey, type CryptoError } from "./errors.ts";
import * as WebCrypto from "./web-crypto.ts";
import type { KeyOptions } from "./web-crypto.ts";

/** X25519 is the simple choice. ECDH is for systems that ask for a NIST curve. */
export type Algorithm = "X25519" | "ECDH";

/** Which curve, and whether the key can be exported. */
export interface Options extends KeyOptions {
  /** For ECDH. P-256 by default. */
  readonly curve?: Curve;
}

/** Make a key pair, for X25519 by default. */
export const generateKey = (
  algorithm: Algorithm = "X25519",
  options: Options = {},
): AsyncResult<CryptoKeyPair, CryptoError> =>
  Result.gen(async function* () {
    const operation = "KeyAgreement.generateKey";
    yield* check(
      algorithm === "X25519" || algorithm === "ECDH",
      operation,
      `X25519 or ECDH, got ${algorithm}`,
    );
    const params = yield* curveParams(operation, algorithm, algorithm === "ECDH", options.curve);
    const { subtle } = yield* WebCrypto.get(options.provider);
    return yield* run(
      operation,
      () =>
        subtle.generateKey(params, options.extractable ?? false, [
          "deriveBits",
        ]) as Promise<CryptoKeyPair>,
    );
  });

/**
 * The secret both sides share: 32 bytes, 48 with P-384 or 66 with P-521. Some X25519 public keys give everyone the same secret, and one of those
 * is an `InvalidKey`.
 */
export const derive = /* @__PURE__ */ Result.fn("KeyAgreement.derive")(async function* (
  privateKey: CryptoKey,
  publicKey: CryptoKey,
  provider?: Crypto,
) {
  const { name } = privateKey.algorithm;
  yield* checkKey(this.name, privateKey, "X25519", "ECDH");
  yield* checkKey(this.name, publicKey, name);
  yield* check(
    privateKey.type === "private" && publicKey.type === "public",
    this.name,
    "your private key, then their public key",
  );
  let bits: number = 256;
  if (name === "ECDH") {
    const [mine, theirs] = [privateKey, publicKey].map(
      (key) => (key.algorithm as EcKeyAlgorithm).namedCurve,
    );
    yield* check(
      mine === theirs,
      this.name,
      `two keys on the same curve, got ${mine} and ${theirs}`,
    );
    bits = CURVES[yield* checkCurve(this.name, mine!)].bits;
  }
  const { subtle } = yield* WebCrypto.get(provider);
  const secret = yield* attempt(
    this.name,
    () => subtle.deriveBits({ name, public: publicKey }, privateKey, bits),
    (error, cause) =>
      error === "OperationError"
        ? InvalidKey.make({ message: "The public key gives no usable secret", cause })
        : undefined,
  );
  return bytes(secret);
});
