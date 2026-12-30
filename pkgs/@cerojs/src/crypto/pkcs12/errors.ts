import { TaggedError } from "../../tagged-error.ts";

/** The password is wrong, or the file is damaged. `Pkcs12.parse` cannot tell which. */
export class WrongPassword
  extends /* @__PURE__ */ TaggedError("WrongPassword")<{
    message: string;
  }> {}

/** The file is not a valid `.p12`, has no password check, is over 16 MiB, or requires too much work to open. */
export class InvalidPkcs12
  extends /* @__PURE__ */ TaggedError("InvalidPkcs12")<{
    message: string;
    cause?: unknown;
  }> {}
