import { TaggedError } from "../tagged-error.ts";

/** The text exceeds the capacity of the largest QR code. A lower `recovery` level holds more text. */
export class QrTooLong extends /* @__PURE__ */ TaggedError("QrTooLong")<{ message: string }> {}

/** The `recovery` is not `L`, `M`, `Q` or `H`, such as an invalid value from a URL. */
export class InvalidRecovery
  extends /* @__PURE__ */ TaggedError("InvalidRecovery")<{ recovery: string; message: string }> {}
