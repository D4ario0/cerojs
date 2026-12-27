/**
 * The Web Crypto of the platform. Every operation in `cerojs/crypto` takes a `provider`, for tests and
 * for hosts that keep it somewhere other than `globalThis.crypto`, which is the default.
 *
 * @module
 */

import { Result } from "../result.ts";
import { CryptoError } from "./errors.ts";

/** For what creates or reads keys. */
export interface KeyOptions {
  /** Allow the secret or private key to be exported or wrapped. `false` by default. */
  readonly extractable?: boolean;
  /** Use this instead of `globalThis.crypto`. */
  readonly provider?: Crypto;
}

/** The provider, or `globalThis.crypto`. It fails without `subtle`, as in a page served over HTTP. */
export const get = (provider: Crypto = globalThis.crypto): Result<Crypto, CryptoError> =>
  provider?.subtle
    ? Result.ok(provider)
    : CryptoError.fail({
        operation: "WebCrypto.get",
        message: "Web Crypto is not available. In a browser it needs HTTPS or localhost",
      });
