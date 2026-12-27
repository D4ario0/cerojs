import { TaggedError } from "../tagged-error.ts";

/** The text has characters, or a length, that this kind of barcode cannot hold. */
export class InvalidBarcode
  extends /* @__PURE__ */ TaggedError("InvalidBarcode")<{ message: string }> {}

/** The last digit does not match the others, so one of them was probably mistyped. */
export class WrongCheckDigit
  extends /* @__PURE__ */ TaggedError("WrongCheckDigit")<{
    /** The digit it should end with. */
    expected: string;
    message: string;
  }> {}
