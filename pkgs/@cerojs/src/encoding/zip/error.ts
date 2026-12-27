import { TaggedError } from "../../tagged-error.ts";

/**
 * A path is invalid or repeats, the archive is truncated or malformed, an entry is encrypted or uses an
 * unsupported method, or an entry's declared size or checksum does not match its data.
 */
export class ZipError
  extends /* @__PURE__ */ TaggedError("ZipError")<{
    message: string;
    /** The entry this failure is about, when there is one. */
    path?: string;
    cause?: unknown;
  }> {}
