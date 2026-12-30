import type { AsyncResult, Result } from "../../result.ts";
import type { Source } from "../../stream/index.ts";
import type { ZipError } from "./error.ts";

/** One file to add to an archive with {@link write}. */
export interface Entry<E = never> {
  /**
   * The path in the archive, with forward slashes. It must not be empty, absolute or repeated. It must not have a
   * drive letter, a backslash, a NUL byte or a `..` segment.
   */
  readonly path: string;
  /** Bytes or a string in memory. For content too large for memory, such as an R2 object, use a stream. */
  readonly content: string | Uint8Array | Source<Uint8Array | Result<Uint8Array, E>>;
  /** The modification time. Default: the current time. */
  readonly modified?: Date;
  /**
   * Whether to compress the content with DEFLATE. `true`, the default, compresses it. `false` stores it
   * unchanged. Stream content is always compressed, so `false` with a stream gives a `ZipError`.
   */
  readonly compress?: boolean;
}

/** One file that {@link read} found in the central directory. Call `bytes()` to unpack it. */
export interface ZipFile {
  readonly path: string;
  /** The uncompressed size that the archive declares. `bytes()` checks the real size against it. */
  readonly size: number;
  readonly modified: Date;
  /**
   * Unpack this file, and check its CRC-32 and size against the values in the archive. Each call counts `size`
   * against the `maxSize` limit of {@link read}. Keep the returned bytes instead of calling `bytes()` again.
   */
  bytes(): AsyncResult<Uint8Array<ArrayBuffer>, ZipError>;
}
