import { TaggedError } from "../tagged-error.ts";

/**
 * An argument that makes no sense, such as a key for another algorithm or a length of 0, or a platform that
 * cannot do it: it has no Web Crypto, or refuses the call.
 */
export class CryptoError
  extends /* @__PURE__ */ TaggedError("CryptoError")<{
    /** What you called, for example `"Mac.sign"`. */
    operation: string;
    message: string;
    cause?: unknown;
  }> {}

/** The key is malformed, or it is not a key for the algorithm it was read with. */
export class InvalidKey
  extends /* @__PURE__ */ TaggedError("InvalidKey")<{
    message: string;
    cause?: unknown;
  }> {}

/** The key is not the one it was encrypted with, or the data was changed. Which of them is not known. */
export class DecryptionFailed
  extends /* @__PURE__ */ TaggedError("DecryptionFailed")<{
    message: string;
    cause?: unknown;
  }> {}

/**
 * The wrapped key was changed, was wrapped with another key, or does not hold the key you described. It
 * has no `cause`: workerd quotes the unwrapped key in the message of one.
 */
export class UnwrapFailed
  extends /* @__PURE__ */ TaggedError("UnwrapFailed")<{
    message: string;
  }> {}

/** A certificate or a `.p12` file uses something we do not support, or that this platform refuses. */
export class UnsupportedAlgorithm
  extends /* @__PURE__ */ TaggedError("UnsupportedAlgorithm")<{
    /** What it is, for example `"1.2.840.113549.1.5.14"` for PBMAC1. */
    oid: string;
    message: string;
  }> {}
