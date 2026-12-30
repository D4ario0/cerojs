import { TaggedError } from "../../tagged-error.ts";

/**
 * `Zip.write` or `Zip.read` failed. The causes include:
 *
 * - an invalid or repeated path
 * - a truncated or malformed archive, or entries that overlap
 * - an entry that uses encryption or an unsupported compression method
 * - an entry whose size or CRC-32 does not match its data
 * - unpacked data beyond the `maxSize` limit
 * - `compress: false` for streamed content, or a file of 4 GiB or more
 * - a source stream that broke
 */
export class ZipError
  extends /* @__PURE__ */ TaggedError("ZipError")<{
    message: string;
    /** The path of the entry that failed, when the failure concerns one entry. */
    path?: string;
    cause?: unknown;
  }> {}
