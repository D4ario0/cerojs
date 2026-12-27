import { TaggedError } from "../tagged-error.ts";

/** The text is longer than the largest QR code holds. A lower `recovery` holds more. */
export class QrTooLong extends /* @__PURE__ */ TaggedError("QrTooLong")<{ message: string }> {}

/** The `recovery` is not `L`, `M`, `Q` or `H`, such as one that came from a URL. */
export class InvalidRecovery
  extends /* @__PURE__ */ TaggedError("InvalidRecovery")<{ recovery: string; message: string }> {}
