import type { AsyncResult, Result } from "../../result.ts";
import type { Source } from "../../stream/index.ts";
import type { ZipError } from "./error.ts";

/** One file to add to an archive with {@link write}. */
export interface Entry<E = never> {
  /** Forward slashes, never absolute and never `..`. */
  readonly path: string;
  /** Bytes or text held in memory, or a stream for content too large for that, such as from R2. */
  readonly content: string | Uint8Array | Source<Uint8Array | Result<Uint8Array, E>>;
  /** Default: now. */
  readonly modified?: Date;
  /** Default: `true`. Streamed content is always deflated: `false` with a stream is a `ZipError`. */
  readonly compress?: boolean;
}

/** One file found by {@link read}, read from the central directory, not yet unpacked. */
export interface ZipFile {
  readonly path: string;
  /** The declared uncompressed size. Not trusted: `bytes()` counts what actually comes out. */
  readonly size: number;
  readonly modified: Date;
  /**
   * Unpack this file and check its CRC-32 and size against what the archive declared. Every call counts
   * toward the `maxSize` of the archive, so keep the bytes instead of calling it again.
   */
  bytes(): AsyncResult<Uint8Array<ArrayBuffer>, ZipError>;
}
