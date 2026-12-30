import { TaggedError } from "../tagged-error.ts";

/** The text is empty, or has characters or a length that the barcode type cannot hold. */
export class InvalidBarcode
  extends /* @__PURE__ */ TaggedError("InvalidBarcode")<{ message: string }> {}

/** The check digit does not match the other digits, so a digit is probably mistyped. */
export class WrongCheckDigit
  extends /* @__PURE__ */ TaggedError("WrongCheckDigit")<{
    /** The correct check digit. */
    expected: string;
    message: string;
  }> {}
