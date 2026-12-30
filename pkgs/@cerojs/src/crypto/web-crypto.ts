/**
 * The Web Crypto of the platform.
 *
 * Most operations in `cerojs/crypto` that use Web Crypto take a `provider`. Use it in tests, or on a host that
 * does not have Web Crypto at `globalThis.crypto`, which is the default. `SecureRandom`, `ChaCha20` and `Sha3`
 * take no `provider`.
 * @module
 */

import { Result } from "../result.ts";
import { CryptoError } from "./errors.ts";

/** The options of functions that create or read keys. */
export interface KeyOptions {
  /** Allow the secret or private key to be exported or wrapped. `false` by default. */
  readonly extractable?: boolean;
  /** Use this instead of `globalThis.crypto`. */
  readonly provider?: Crypto;
}

/**
 * `provider`, or `globalThis.crypto` by default. It is a `CryptoError` when the object has no `subtle`, as in a
 * page served over HTTP.
 */
export const get = (provider: Crypto = globalThis.crypto): Result<Crypto, CryptoError> =>
  provider?.subtle
    ? Result.ok(provider)
    : CryptoError.fail({
        operation: "WebCrypto.get",
        message: "Web Crypto is not available. In a browser it needs HTTPS or localhost",
      });
