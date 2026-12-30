/**
 * Compress and decompress bytes with gzip, zlib (`deflate`) or raw DEFLATE.
 *
 * The runtime compresses with `CompressionStream`, which accepts only streams and has no size limit. A file of a
 * few kilobytes can decompress to gigabytes and exhaust the memory of your server. `compress` and `decompress`
 * take bytes and return bytes. The `maxSize` option of `decompress` stops at a size that you choose.
 *
 * The format `deflate` is the zlib wrapper (RFC 1950), which PNG and `Content-Encoding: deflate` use. The format
 * `deflate-raw` (RFC 1951) has no header and no checksum. ZIP entries use it.
 *
 * @example
 * ```ts
 * import { Compression, Utf8 } from "cerojs/encoding";
 *
 * const packed = yield* Compression.compress(Utf8.encode("aaaaaaaa"), "gzip");
 * const text = await Compression.decompress(packed, "gzip").flatMap(bytes => Utf8.decode(bytes));
 * // Ok("aaaaaaaa")
 * ```
 * @module
 */

import { concat } from "./bytes.ts";
import { Result, type AsyncResult } from "../result.ts";
import { Stream, type Source, type SourceError } from "../stream/index.ts";
import { TaggedError } from "../tagged-error.ts";

/** `gzip` (RFC 1952), `deflate` (zlib, RFC 1950) or `deflate-raw` (RFC 1951). */
export type Format = "gzip" | "deflate" | "deflate-raw";

/**
 * Compression or decompression failed. The causes are:
 *
 * - The input is not valid data in the format.
 * - The decompressed output is larger than `maxSize` bytes.
 * - The runtime does not support the format.
 */
export class CompressionError
  extends /* @__PURE__ */ TaggedError("CompressionError")<{
    format: Format;
    message: string;
    cause?: unknown;
  }> {}

type Transform = {
  readonly writable: WritableStream<BufferSource>;
  readonly readable: ReadableStream<Uint8Array>;
};

const open = (
  name: string,
  format: Format,
  make: (f: Format) => Transform,
): Result<Transform, CompressionError> =>
  Result.try(
    () => make(format),
    (cause: unknown) =>
      CompressionError.make({
        format,
        message: `${name}: this runtime cannot handle ${format}`,
        cause,
      }),
  );

/** Write bytes into a transform. The readable side of the transform reports any failure. */
function feed({ writable }: Transform, bytes: Uint8Array): void {
  const writer = writable.getWriter();
  writer.write(copy(bytes) as Uint8Array<ArrayBuffer>).catch(() => {});
  writer.close().catch(() => {});
}

// A view over a SharedArrayBuffer is not a valid BufferSource for the stream.
const copy = (bytes: Uint8Array): Uint8Array =>
  bytes.buffer instanceof ArrayBuffer ? bytes : bytes.slice();

class TooLarge {
  constructor(readonly limit: number) {}
}

/** Read a whole transform's output, capping it at `maxSize` bytes when given. */
function readWhole(
  readable: ReadableStream<Uint8Array>,
  maxSize?: number,
): AsyncResult<Uint8Array<ArrayBuffer>, unknown> {
  let total = 0;
  return Stream.from(readable as AsyncIterable<Uint8Array>, (cause: unknown) => cause)
    .tap((chunk) => {
      total += chunk.length;
      if (maxSize !== undefined && total > maxSize) return Result.error(new TooLarge(maxSize));
      return undefined;
    })
    .reduce<Uint8Array[], Uint8Array[]>((all, chunk) => {
      all.push(chunk);
      return all;
    }, [])
    .map((chunks) => concat(chunks));
}

/** Compress bytes. A runtime that does not support the format gives a `CompressionError`. */
export const compress = (
  bytes: Uint8Array,
  format: Format,
): AsyncResult<Uint8Array<ArrayBuffer>, CompressionError> =>
  Result.gen(async function* () {
    const stream = yield* open("Compression.compress", format, (f) => new CompressionStream(f));
    feed(stream, bytes);
    return yield* readWhole(stream.readable).mapError((cause) =>
      CompressionError.make({ format, message: "Compression.compress: could not compress", cause }),
    );
  });

/**
 * Decompress bytes that `compress` or a compatible tool produced.
 *
 * @param options - `maxSize` is the largest accepted output, in bytes. It protects memory against a small input
 *   that expands to much more data. `decompress` ignores the size that the input declares. Default: no limit.
 * @returns A `CompressionError` for one of these:
 *   - data that is not valid in the format, such as a truncated file or a wrong format
 *   - output larger than `maxSize`
 *   - a format that the runtime does not support
 */
export function decompress(
  bytes: Uint8Array,
  format: Format,
  options: { readonly maxSize?: number } = {},
): AsyncResult<Uint8Array<ArrayBuffer>, CompressionError> {
  const { maxSize } = options;
  return Result.gen(async function* () {
    const stream = yield* open("Compression.decompress", format, (f) => new DecompressionStream(f));
    feed(stream, bytes);
    return yield* readWhole(stream.readable, maxSize).mapError((cause) =>
      CompressionError.make({
        format,
        message:
          cause instanceof TooLarge
            ? `Compression.decompress: more than ${cause.limit} bytes of ${format} data`
            : `Compression.decompress: invalid ${format} data`,
        cause: cause instanceof TooLarge ? undefined : cause,
      }),
    );
  });
}

/**
 * Compress a stream of bytes one chunk at a time, for content too large to hold in memory.
 *
 * Compression starts when you read the returned stream. A failed `Result` from the source ends the stream with
 * the error of that `Result`. A `ReadableStream` source that breaks ends the stream with a `ReadError`. A failure
 * of the compression is a `CompressionError`.
 *
 * @example
 * ```ts
 * return new Response(Compression.compressStream(request.body, "gzip").toReadable());
 * ```
 */
export function compressStream<S extends Source<Uint8Array | Result<Uint8Array, any>>>(
  source: S,
  format: Format,
): Stream<Uint8Array<ArrayBuffer>, SourceError<S> | CompressionError> {
  return pipeThrough(
    Stream.from(source) as Stream<Uint8Array, SourceError<S>>,
    () => open("Compression.compressStream", format, (f) => new CompressionStream(f)),
    (cause) =>
      CompressionError.make({
        format,
        message: "Compression.compressStream: could not compress",
        cause,
      }),
  );
}

/**
 * Decompress a stream of bytes one chunk at a time.
 *
 * A bad byte can appear late, so you can receive chunks before the `CompressionError`. Do not commit the data
 * that you wrote until the stream ends without an error. A failed `Result` from the source ends the stream with
 * the error of that `Result`. A `ReadableStream` source that breaks ends the stream with a `ReadError`.
 *
 * @param options - `maxSize` is the largest accepted total output, in bytes. A larger output ends the stream with
 *   a `CompressionError`. The stream does not deliver the chunk that passes the limit. Default: no limit.
 *
 * @example
 * ```ts
 * const lines = Compression.decompressStream(request.body, "gzip", { maxSize: 10_000_000 })
 *   .decodeText()
 *   .lines();
 * ```
 */
export function decompressStream<S extends Source<Uint8Array | Result<Uint8Array, any>>>(
  source: S,
  format: Format,
  options: { readonly maxSize?: number } = {},
): Stream<Uint8Array<ArrayBuffer>, SourceError<S> | CompressionError> {
  const { maxSize } = options;
  const decoded = pipeThrough(
    Stream.from(source) as Stream<Uint8Array, SourceError<S>>,
    () => open("Compression.decompressStream", format, (f) => new DecompressionStream(f)),
    (cause) =>
      new CompressionError({
        format,
        message: `Compression.decompressStream: invalid ${format} data`,
        cause,
      }),
  );
  if (maxSize === undefined) return decoded;
  let total = 0;
  return decoded.tap((chunk) => {
    total += chunk.length;
    if (total > maxSize) {
      return Result.error(
        new CompressionError({
          format,
          message: `Compression.decompressStream: more than ${maxSize} bytes of ${format} data`,
        }),
      );
    }
    return undefined;
  }) as Stream<Uint8Array<ArrayBuffer>, SourceError<S> | CompressionError>;
}

/**
 * Pump a source stream into a platform transform and read the transform output. The function keeps the error
 * type of the source, which the native `pipeThrough` would lose. It writes and reads at the same time. Otherwise
 * a transform that needs several writes before its first output would deadlock.
 *
 * When the caller stops early, such as with `take` or a cancelled response, the runtime cancels the readable
 * side. The next write then fails, and the loop that reads the source stops.
 */
function pipeThrough<E>(
  source: Stream<Uint8Array, E>,
  makeTransform: () => Result<Transform, CompressionError>,
  onReject: (cause: unknown) => CompressionError,
): Stream<Uint8Array<ArrayBuffer>, E | CompressionError> {
  return Stream.from<any>({
    async *[Symbol.asyncIterator](): AsyncGenerator<unknown> {
      const made = makeTransform();
      if (!made.ok) return yield made;
      const transform = made.value;
      const writer = transform.writable.getWriter();
      let sourceFailure: { readonly error: E } | undefined;
      // What the source threw instead of giving an error item.
      let thrown: { readonly cause: unknown } | undefined;

      const pump = (async () => {
        try {
          for await (const item of source) {
            if (!item.ok) {
              sourceFailure = { error: item.error };
              break;
            }
            const written = await Result.try(() =>
              writer.write(item.value as Uint8Array<ArrayBuffer>),
            );
            if (!written.ok) break; // the reader side closed or errored first
          }
        } catch (cause) {
          thrown = { cause };
        }
        await Result.try(() =>
          thrown
            ? writer.abort(thrown.cause)
            : sourceFailure
              ? writer.abort(sourceFailure.error)
              : writer.close(),
        );
      })();

      // A failure of the source aborts the writer, which in turn errors the readable side: prefer the
      // source's own error over whatever the transform reports for that abort.
      const reading = Stream.from(
        transform.readable as AsyncIterable<Uint8Array>,
        (cause: unknown): E | CompressionError =>
          sourceFailure ? sourceFailure.error : onReject(cause),
      );
      try {
        for await (const chunk of reading) {
          if (!chunk.ok) {
            if (thrown) break;
            return yield Result.error(chunk.error);
          }
          yield chunk.value;
        }
        await pump;
        if (thrown) throw thrown.cause;
        if (sourceFailure) yield Result.error(sourceFailure.error);
      } finally {
        await pump;
      }
    },
  }) as Stream<Uint8Array<ArrayBuffer>, E | CompressionError>;
}
