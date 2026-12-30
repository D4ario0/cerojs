import { TaggedError } from "../../tagged-error.ts";

/** Do not accept the token. Tell the sender of the token only that it is invalid. `reason` is for your logs. */
export class InvalidToken
  extends /* @__PURE__ */ TaggedError("InvalidToken")<{
    reason:
      /** The token is not a signed JWT, needs an unsupported extension, or has invalid claims. */
      | "malformed"
      /** The algorithm in the token is not supported, or does not fit the key. */
      | "algorithm"
      /** The key set has no single key for the token. */
      | "unknown-key"
      /** The signature is wrong. */
      | "signature"
      /** The `typ` of the token is missing or differs from the option `type`. */
      | "type"
      /** The option `issuer` does not include the `iss` of the token. */
      | "issuer"
      /** The option `audience` includes no value of the `aud` of the token. */
      | "audience"
      /** The `nbf` of the token is in the future. */
      | "not-yet-valid"
      /** The token has no `exp`, and the option `allowNoExpiry` is not `true`. */
      | "no-expiry";
    message: string;
  }> {}

/** The token expired. `expiredAt` is its `exp`, in Unix seconds. */
export class TokenExpired
  extends /* @__PURE__ */ TaggedError("TokenExpired")<{
    expiredAt: number;
    message: string;
  }> {}

/**
 * The key set could not be loaded, so the validity of the token is unknown. Answer with a 503 status, not a
 * 401.
 */
export class JwksError
  extends /* @__PURE__ */ TaggedError("JwksError")<{
    message: string;
    cause: unknown;
  }> {}

/**
 * The JWK is not usable as a key. `reason` is for your logs. Tell the client only that the key is not usable.
 */
export class InvalidJwk
  extends /* @__PURE__ */ TaggedError("InvalidJwk")<{
    reason:
      /** The JWK is not a public key for the algorithm, or its `use` or `key_ops` does not allow verifying. */
      | "algorithm"
      /** `Jwk.thumbprint` does not know the key type (`kty`). */
      | "unsupported"
      /** A member that `Jwk.thumbprint` needs is missing. */
      | "missing"
      /** An RSA key has fewer than 2048 bits. */
      | "weak"
      /** The runtime refuses the key. */
      | "import";
    message: string;
  }> {}
