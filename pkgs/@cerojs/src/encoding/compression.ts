/**
 * Compress and decompress bytes with gzip, zlib (`deflate`) or raw DEFLATE.
 *
 * The platform does the work, with `CompressionStream`, but it only takes streams and has no limit. A file of
 * a few kilobytes can decompress to gigabytes and take your server with it. Here you pass bytes and get bytes,
 * and with `maxSize` `decompress` stops in time.
 *
 * `deflate` is the zlib wrapper (RFC 1950), the format PNG and `Content-Encoding: deflate` use. `deflate-raw`
 * (RFC 1951) has no header or checksum, as in ZIP entries.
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
 * The input is not valid data in the format, decompressing it produced more than `maxSize` bytes, or the runtime does
 * not have the format.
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

/** Put bytes through a transform. What goes wrong comes out of the readable side. */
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

/** Compress bytes. */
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
 * Decompress bytes made by `compress` or an equivalent tool.
 *
 * @param maxSize - Fail once more than this many bytes have come out, to cap memory against a small
 *   input that decompresses to a lot more. The declared size inside the format is not trusted. Unlimited
 *   by default.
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

/** Compress a stream of bytes one chunk at a time, for content too large to hold in memory. */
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

/** Decompress a stream of bytes one chunk at a time. */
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
 * Pump a source stream into a platform transform and read its output, keeping the source's own error
 * type instead of the plain rejection `pipeThrough` would produce. Writing and reading run at once: a
 * transform that needs several writes before it yields output would otherwise deadlock. Stopping early
 * (the caller closes the generator, as `take` or a cancelled response do) cancels the source read loop
 * below, whose `finally` aborts the writer and unblocks the pump.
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

      const pump = (async () => {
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
        await Result.try(() =>
          sourceFailure ? writer.abort(sourceFailure.error) : writer.close(),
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
          if (!chunk.ok) return yield Result.error(chunk.error);
          yield chunk.value;
        }
        await pump;
        if (sourceFailure) yield Result.error(sourceFailure.error);
      } finally {
        await pump;
      }
    },
  }) as Stream<Uint8Array<ArrayBuffer>, E | CompressionError>;
}
