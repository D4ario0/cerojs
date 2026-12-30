import { Result } from "../../result.ts";
import { isReadable, Stream, type Source } from "../../stream/index.ts";
import { crc32 } from "../checksum.ts";
import { compress, compressStream } from "../compression.ts";
import { concat } from "../bytes.ts";
import { encode as utf8 } from "../utf8.ts";
import {
  CENTRAL_SIGNATURE,
  DATA_DESCRIPTOR_SIGNATURE,
  EOCD_SIGNATURE,
  FLAG_DATA_DESCRIPTOR,
  FLAG_UTF8,
  LOCAL_SIGNATURE,
  MAX_UINT32,
  METHOD_DEFLATE,
  METHOD_STORED,
  ZIP64_EOCD_SIGNATURE,
  ZIP64_LOCATOR_SIGNATURE,
  dosDateTime,
  extendedTimestampExtra,
  isAscii,
  zip64Extra,
} from "./binary.ts";
import { messageOf } from "../not-writable.ts";
import { ZipError } from "./error.ts";
import type { Entry } from "./types.ts";

/** A stream that calls `open` for a new generator each time you read the stream. */
const generate = (open: () => AsyncGenerator<unknown>): Stream<any, any> =>
  Stream.from({ [Symbol.asyncIterator]: open });

function validatePath(path: string, seen: ReadonlySet<string>): ZipError | undefined {
  const fail = (message: string) =>
    ZipError.make({ message: `Zip.write: ${message}: ${JSON.stringify(path)}`, path });
  if (path.length === 0) return fail("empty path");
  if (path.includes("\\")) return fail("path has a backslash");
  if (path.includes("\0")) return fail("path has a NUL byte");
  if (path.startsWith("/")) return fail("path is absolute");
  if (/^[A-Za-z]:/.test(path)) return fail("path has a drive letter");
  if (path.split("/").includes("..")) return fail("path has a .. segment");
  if (seen.has(path)) return fail("path is repeated in the archive");
  return undefined;
}

const notCompressed = (path: string, cause: unknown) =>
  ZipError.fail({ message: `Zip.write: could not compress ${path}`, path, cause });

interface HeaderFields {
  readonly name: Uint8Array;
  readonly flags: number;
  readonly method: number;
  readonly time: number;
  readonly date: number;
  readonly crc: number;
  readonly csize: number;
  readonly usize: number;
  readonly extra: Uint8Array;
}

function localHeader(f: HeaderFields): Uint8Array {
  const bytes = new Uint8Array(30 + f.name.length + f.extra.length);
  const view = new DataView(bytes.buffer);
  view.setUint32(0, LOCAL_SIGNATURE, true);
  view.setUint16(4, 20, true);
  view.setUint16(6, f.flags, true);
  view.setUint16(8, f.method, true);
  view.setUint16(10, f.time, true);
  view.setUint16(12, f.date, true);
  view.setUint32(14, f.crc >>> 0, true);
  view.setUint32(18, f.csize >>> 0, true);
  view.setUint32(22, f.usize >>> 0, true);
  view.setUint16(26, f.name.length, true);
  view.setUint16(28, f.extra.length, true);
  bytes.set(f.name, 30);
  bytes.set(f.extra, 30 + f.name.length);
  return bytes;
}

function dataDescriptor(crc: number, csize: number, usize: number): Uint8Array {
  const bytes = new Uint8Array(16);
  const view = new DataView(bytes.buffer);
  view.setUint32(0, DATA_DESCRIPTOR_SIGNATURE, true);
  view.setUint32(4, crc >>> 0, true);
  view.setUint32(8, csize >>> 0, true);
  view.setUint32(12, usize >>> 0, true);
  return bytes;
}

function centralEntry(f: HeaderFields & { readonly offset: number }): Uint8Array {
  const offsetOverflow = f.offset >= MAX_UINT32;
  const extra = offsetOverflow ? concat([f.extra, zip64Extra([BigInt(f.offset)])]) : f.extra;
  const bytes = new Uint8Array(46 + f.name.length + extra.length);
  const view = new DataView(bytes.buffer);
  view.setUint32(0, CENTRAL_SIGNATURE, true);
  view.setUint16(4, 0x0314, true); // version made by: a Unix host, spec version 20
  view.setUint16(6, offsetOverflow ? 45 : 20, true);
  view.setUint16(8, f.flags, true);
  view.setUint16(10, f.method, true);
  view.setUint16(12, f.time, true);
  view.setUint16(14, f.date, true);
  view.setUint32(16, f.crc >>> 0, true);
  view.setUint32(20, f.csize >>> 0, true);
  view.setUint32(24, f.usize >>> 0, true);
  view.setUint16(28, f.name.length, true);
  view.setUint16(30, extra.length, true);
  view.setUint16(32, 0, true); // comment length
  view.setUint16(34, 0, true); // disk number start
  view.setUint16(36, 0, true); // internal attributes
  view.setUint32(38, 0o100644 << 16, true); // external attributes: a regular file, unix mode 0644
  view.setUint32(42, offsetOverflow ? MAX_UINT32 : f.offset, true);
  bytes.set(f.name, 46);
  bytes.set(extra, 46 + f.name.length);
  return bytes;
}

function eocd(entryCount: number, cdSize: number, cdOffset: number): Uint8Array {
  // 0xffff itself is reserved to mean "see the ZIP64 record", so an archive with exactly that many
  // entries needs one too, not just one with more.
  const overflowCount = entryCount >= 0xffff;
  const overflowSize = cdSize >= MAX_UINT32 || cdOffset >= MAX_UINT32;
  const bytes = new Uint8Array(22);
  const view = new DataView(bytes.buffer);
  view.setUint32(0, EOCD_SIGNATURE, true);
  view.setUint16(8, overflowCount ? 0xffff : entryCount, true);
  view.setUint16(10, overflowCount ? 0xffff : entryCount, true);
  view.setUint32(12, overflowSize ? MAX_UINT32 : cdSize, true);
  view.setUint32(16, overflowSize ? MAX_UINT32 : cdOffset, true);
  return bytes;
}

function zip64Eocd(entryCount: number, cdSize: number, cdOffset: number): Uint8Array {
  const bytes = new Uint8Array(56);
  const view = new DataView(bytes.buffer);
  view.setUint32(0, ZIP64_EOCD_SIGNATURE, true);
  view.setBigUint64(4, 44n, true);
  view.setUint16(12, 0x0314, true);
  view.setUint16(14, 45, true);
  view.setBigUint64(24, BigInt(entryCount), true);
  view.setBigUint64(32, BigInt(entryCount), true);
  view.setBigUint64(40, BigInt(cdSize), true);
  view.setBigUint64(48, BigInt(cdOffset), true);
  return bytes;
}

function zip64Locator(zip64EocdOffset: number): Uint8Array {
  const bytes = new Uint8Array(20);
  const view = new DataView(bytes.buffer);
  view.setUint32(0, ZIP64_LOCATOR_SIGNATURE, true);
  view.setBigUint64(8, BigInt(zip64EocdOffset), true);
  view.setUint32(16, 1, true);
  return bytes;
}

/**
 * Write entries to a ZIP archive as a stream, with one file in memory at a time. For `string` or `Uint8Array`
 * content, `write` puts the CRC-32 and sizes in the local header. It compresses the content unless `compress` is
 * `false`. It compresses stream content as the content arrives. The size is then unknown in advance, so the header
 * sets flag bit 3. A data descriptor after the data holds the size and CRC-32.
 *
 * The returned stream ends with a `ZipError` for one of these:
 *
 * - an invalid or repeated path
 * - `compress: false` with stream content
 * - a file of 4 GiB or more
 * - a `ReadableStream`, of entries or of content, that breaks
 *
 * A failed `Result` from the entries or from a content stream ends the returned stream with the same error. The
 * stream has already delivered earlier entries, so the archive is then incomplete.
 *
 * @example
 * ```ts
 * const archive = Zip.write([
 *   { path: "notes.txt", content: "hello" },
 *   { path: "photo.jpg", content: photo, compress: false }, // already compressed
 * ]);
 * ```
 */
export function write<E = never>(
  entries: Source<Entry<E> | Result<Entry<E>, E>>,
): Stream<Uint8Array<ArrayBuffer>, E | ZipError> {
  return generate(async function* () {
    try {
      yield* archive(entries);
    } catch (cause) {
      yield ZipError.fail({ message: `Zip.write: ${messageOf(cause)}`, cause });
    }
  });
}

async function* archive<E>(
  entries: Source<Entry<E> | Result<Entry<E>, E>>,
): AsyncGenerator<unknown> {
  const seen = new Set<string>();
  const central: Uint8Array[] = [];
  let offset = 0;
  const track = <T extends Uint8Array>(chunk: T): T => {
    offset += chunk.length;
    return chunk;
  };

  for await (const result of Stream.from(entries) as Stream<Entry<E>, E>) {
    if (!result.ok) {
      return yield isReadable(entries)
        ? ZipError.fail({
            message: "Zip.write: the entries broke while they were read",
            cause: result.error,
          })
        : Result.error(result.error);
    }
    const entry = result.value;

    const invalid = validatePath(entry.path, seen);
    if (invalid) return yield Result.error(invalid);
    seen.add(entry.path);

    const name = utf8(entry.path);
    const modified = entry.modified ?? new Date();
    const { date, time } = dosDateTime(modified);
    const extra = extendedTimestampExtra(modified);
    const flags = isAscii(entry.path) ? 0 : FLAG_UTF8;
    const localOffset = offset;
    const isStream = typeof entry.content !== "string" && !(entry.content instanceof Uint8Array);

    if (isStream && entry.compress === false) {
      return yield ZipError.fail({
        message:
          "Zip.write: a streamed entry cannot be stored without compression, since a stored entry written with a data descriptor is misread by some streaming readers",
        path: entry.path,
      });
    }

    if (!isStream) {
      const raw =
        typeof entry.content === "string" ? utf8(entry.content) : (entry.content as Uint8Array);
      const usize = raw.length;
      const deflate = entry.compress !== false;
      const packed = deflate ? await compress(raw, "deflate-raw") : Result.ok(raw);
      if (!packed.ok) return yield notCompressed(entry.path, packed.error);
      const body = packed.value;
      const csize = body.length;
      if (usize >= MAX_UINT32 || csize >= MAX_UINT32) {
        return yield ZipError.fail({
          message: `Zip.write: ${entry.path} is too large for a single entry (over 4 GiB)`,
          path: entry.path,
        });
      }
      const crc = crc32(raw);
      const fields: HeaderFields = {
        name,
        flags,
        method: deflate ? METHOD_DEFLATE : METHOD_STORED,
        time,
        date,
        crc,
        csize,
        usize,
        extra,
      };
      yield track(localHeader(fields));
      if (body.length > 0) yield track(body);
      central.push(centralEntry({ ...fields, offset: localOffset }));
      continue;
    }

    const streamFlags = flags | FLAG_DATA_DESCRIPTOR;
    yield track(
      localHeader({
        name,
        flags: streamFlags,
        method: METHOD_DEFLATE,
        time,
        date,
        crc: 0,
        csize: 0,
        usize: 0,
        extra,
      }),
    );

    let crc = 0;
    let usize = 0;
    let failure: { readonly error: E } | undefined;
    const content = Stream.from(entry.content) as Stream<Uint8Array, E>;
    const counted: Stream<Uint8Array, E> = generate(async function* () {
      for await (const item of content) {
        if (item.ok) {
          crc = crc32(item.value, crc);
          usize += item.value.length;
        } else failure = { error: item.error };
        yield item;
      }
    });
    let csize = 0;
    for await (const chunk of compressStream(counted, "deflate-raw")) {
      if (!chunk.ok) {
        // Without a content failure, the compression failed. Otherwise report the failure of the content.
        if (!failure) return yield notCompressed(entry.path, chunk.error);
        return yield isReadable(entry.content)
          ? ZipError.fail({
              message: `Zip.write: the content of ${entry.path} broke while it was read`,
              path: entry.path,
              cause: failure.error,
            })
          : Result.error(failure.error);
      }
      csize += chunk.value.length;
      yield track(chunk.value);
    }

    if (usize >= MAX_UINT32 || csize >= MAX_UINT32) {
      return yield ZipError.fail({
        message: `Zip.write: ${entry.path} is too large for a streamed entry (over 4 GiB)`,
        path: entry.path,
      });
    }
    yield track(dataDescriptor(crc, csize, usize));
    central.push(
      centralEntry({
        name,
        flags: streamFlags,
        method: METHOD_DEFLATE,
        time,
        date,
        crc,
        csize,
        usize,
        extra,
        offset: localOffset,
      }),
    );
  }

  const cdOffset = offset;
  for (const record of central) yield track(record);
  const cdSize = offset - cdOffset;

  const entryCount = central.length;
  if (entryCount >= 0xffff || cdOffset >= MAX_UINT32 || cdSize >= MAX_UINT32) {
    const zip64EocdOffset = offset;
    yield track(zip64Eocd(entryCount, cdSize, cdOffset));
    yield track(zip64Locator(zip64EocdOffset));
  }
  yield track(eocd(entryCount, cdSize, cdOffset));
}
