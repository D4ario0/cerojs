import { TaggedError } from "../../tagged-error.ts";

/** Do not accept the token. To whoever sent it, say only that: `reason` is for your logs. */
export class InvalidToken
  extends /* @__PURE__ */ TaggedError("InvalidToken")<{
    reason:
      /** It is not a signed JWT. */
      | "malformed"
      /** The key is for another algorithm than the one it names. */
      | "algorithm"
      /** The key set does not have its key. */
      | "unknown-key"
      | "signature"
      /** Another `typ` than the one you asked for. */
      | "type"
      | "issuer"
      | "audience"
      | "not-yet-valid"
      /** It would be valid forever. */
      | "no-expiry";
    message: string;
  }> {}

/** The token was valid until `expiredAt`, in Unix seconds. */
export class TokenExpired
  extends /* @__PURE__ */ TaggedError("TokenExpired")<{
    expiredAt: number;
    message: string;
  }> {}

/** The key set could not be loaded, so nobody knows whether the token is valid: a 503, not a 401. */
export class JwksError
  extends /* @__PURE__ */ TaggedError("JwksError")<{
    message: string;
    cause: unknown;
  }> {}

/** The JWK cannot be used as the key it says. `reason` is for your logs: say only that the key is not usable. */
export class InvalidJwk
  extends /* @__PURE__ */ TaggedError("InvalidJwk")<{
    reason:
      /** Not a public key of that algorithm, or not for signing. */
      | "algorithm"
      /** The key type or curve is not one that JWT uses. */
      | "unsupported"
      /** A member that identifies the key is missing. */
      | "missing"
      /** Too short to trust. */
      | "weak"
      /** The runtime refuses the key. */
      | "import";
    message: string;
  }> {}
