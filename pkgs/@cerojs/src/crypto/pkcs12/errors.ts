import { TaggedError } from "../../tagged-error.ts";

/** The password is not the one of the file, or the file was damaged. Which of them is not known. */
export class WrongPassword
  extends /* @__PURE__ */ TaggedError("WrongPassword")<{
    message: string;
  }> {}

/** Not a `.p12`, one without a password check, or one that asks for too much work to open. */
export class InvalidPkcs12
  extends /* @__PURE__ */ TaggedError("InvalidPkcs12")<{
    message: string;
    cause?: unknown;
  }> {}
