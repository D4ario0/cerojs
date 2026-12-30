import { TaggedError } from "../tagged-error.ts";

/**
 * An operation cannot run. Either an argument is wrong, such as a key for another algorithm or a length of 0.
 * Or the platform has no Web Crypto, or Web Crypto refuses the call.
 */
export class CryptoError
  extends /* @__PURE__ */ TaggedError("CryptoError")<{
    /** The function that you called, for example `"Mac.sign"`. */
    operation: string;
    message: string;
    cause?: unknown;
  }> {}

/** The key does not have a valid form, or it is not a key for the algorithm that you gave when you read it. */
export class InvalidKey
  extends /* @__PURE__ */ TaggedError("InvalidKey")<{
    message: string;
    cause?: unknown;
  }> {}

/**
 * Decryption failed: the key is wrong, or the data is wrong or changed. The error does not say which of these
 * happened.
 */
export class DecryptionFailed
  extends /* @__PURE__ */ TaggedError("DecryptionFailed")<{
    message: string;
    cause?: unknown;
  }> {}

/**
 * `KeyWrap.unwrap` could not give you the key. The wrapped bytes changed, or the wrapping key is wrong, or the
 * bytes do not hold the key that you described.
 *
 * This error has no `cause`, because the error of workerd can quote the unwrapped key in its message.
 */
export class UnwrapFailed
  extends /* @__PURE__ */ TaggedError("UnwrapFailed")<{
    message: string;
  }> {}

/**
 * A certificate or a `.p12` file uses an algorithm that cerojs does not support, or that this platform refuses.
 */
export class UnsupportedAlgorithm
  extends /* @__PURE__ */ TaggedError("UnsupportedAlgorithm")<{
    /**
     * The object identifier (OID) of the unsupported algorithm, for example `"1.2.840.113549.1.5.14"` for
     * PBMAC1.
     */
    oid: string;
    message: string;
  }> {}
