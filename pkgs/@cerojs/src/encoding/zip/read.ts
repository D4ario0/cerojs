import { Result, type AsyncResult } from "../../result.ts";
import { crc32 } from "../checksum.ts";
import { decompress } from "../compression.ts";
import { equals } from "../bytes.ts";
import {
  CENTRAL_SIGNATURE,
  EOCD_SIGNATURE,
  FLAG_ENCRYPTED,
  LOCAL_SIGNATURE,
  MAX_UINT32,
  METHOD_DEFLATE,
  METHOD_STORED,
  ZIP64_EOCD_SIGNATURE,
  ZIP64_LOCATOR_SIGNATURE,
  fromDosDateTime,
  invalidPathReason,
  readExtendedTimestamp,
  readZip64Extra,
} from "./binary.ts";
import { messageOf } from "../not-writable.ts";
import { ZipError } from "./error.ts";
import type { ZipFile } from "./types.ts";

/** Far below the 128 MB memory of a Worker, so the rest of the request has room. */
const DEFAULT_MAX_SIZE = 32 * 1024 * 1024;

function fail(message: string, path?: string): never {
  throw ZipError.make({ message: `Zip.read: ${message}`, path });
}

function asZipError(cause: unknown): ZipError {
  return ZipError.is(cause)
    ? cause
    : ZipError.make({ message: `Zip.read: ${messageOf(cause)}`, cause });
}

const utf8Decoder = new TextDecoder("utf-8");
const decodeName = (bytes: Uint8Array): string => utf8Decoder.decode(bytes);

interface Parsed {
  readonly path: string;
  readonly size: number;
  readonly modified: Date;
  readonly method: number;
  readonly crc: number;
  readonly dataStart: number;
  readonly dataEnd: number;
}

/**
 * Find the end of central directory record, searching from the end of the archive. When a count or offset
 * overflowed, also read the ZIP64 record before it. Return the offset and size of the central directory, and the
 * entry count. This function does not validate these three values. `parseEntry` checks each record.
 */
function findCentralDirectory(archive: Uint8Array): {
  readonly offset: number;
  readonly size: number;
  readonly count: number;
} {
  const view = new DataView(archive.buffer, archive.byteOffset, archive.byteLength);
  const searchStart = Math.max(0, archive.length - 22 - 0xffff);
  let eocdAt = -1;
  for (let i = archive.length - 22; i >= searchStart; i--) {
    if (view.getUint32(i, true) !== EOCD_SIGNATURE) continue;
    const commentLength = view.getUint16(i + 20, true);
    if (i + 22 + commentLength === archive.length) {
      eocdAt = i;
      break;
    }
  }
  if (eocdAt < 0)
    fail(
      "could not find the end of central directory record; the archive is truncated or not a ZIP",
    );

  let count = view.getUint16(eocdAt + 10, true);
  let size = view.getUint32(eocdAt + 12, true);
  let offset = view.getUint32(eocdAt + 16, true);

  if (count === 0xffff || size === MAX_UINT32 || offset === MAX_UINT32) {
    const locatorAt = eocdAt - 20;
    if (locatorAt < 0 || view.getUint32(locatorAt, true) !== ZIP64_LOCATOR_SIGNATURE)
      fail("missing the ZIP64 end of central directory locator");
    const zip64At = Number(view.getBigUint64(locatorAt + 8, true));
    if (
      zip64At < 0 ||
      zip64At + 56 > archive.length ||
      view.getUint32(zip64At, true) !== ZIP64_EOCD_SIGNATURE
    ) {
      fail("missing the ZIP64 end of central directory record");
    }
    count = Number(view.getBigUint64(zip64At + 32, true));
    size = Number(view.getBigUint64(zip64At + 40, true));
    offset = Number(view.getBigUint64(zip64At + 48, true));
  }
  return { offset, size, count };
}

interface ParsedEntry {
  readonly entry: Parsed | undefined; // undefined for a directory entry, which is skipped
  readonly recordLength: number;
}

/** One central directory entry, with its local header checked and its data location resolved. */
function parseEntry(archive: Uint8Array, at: number): ParsedEntry {
  const view = new DataView(archive.buffer, archive.byteOffset, archive.byteLength);
  if (at + 46 > archive.length || view.getUint32(at, true) !== CENTRAL_SIGNATURE) {
    fail("the central directory is corrupt");
  }
  const flags = view.getUint16(at + 8, true);
  const method = view.getUint16(at + 10, true);
  const time = view.getUint16(at + 12, true);
  const date = view.getUint16(at + 14, true);
  const crc = view.getUint32(at + 16, true) >>> 0;
  let csize = view.getUint32(at + 20, true) >>> 0;
  let usize = view.getUint32(at + 24, true) >>> 0;
  const nameLength = view.getUint16(at + 28, true);
  const extraLength = view.getUint16(at + 30, true);
  const commentLength = view.getUint16(at + 32, true);
  let localOffset = view.getUint32(at + 42, true) >>> 0;

  const nameStart = at + 46;
  const extraStart = nameStart + nameLength;
  const end = extraStart + extraLength + commentLength;
  if (end > archive.length) fail("the central directory is corrupt");
  const recordLength = end - at;

  const nameBytes = archive.subarray(nameStart, extraStart);
  const extraBytes = archive.subarray(extraStart, extraStart + extraLength);
  const path = decodeName(nameBytes);

  if (path.endsWith("/")) return { entry: undefined, recordLength }; // a directory entry, not a file

  const invalid = invalidPathReason(path);
  if (invalid) fail(invalid, path);
  if (flags & FLAG_ENCRYPTED) fail("is encrypted, which is not supported", path);
  if (method !== METHOD_STORED && method !== METHOD_DEFLATE)
    fail(`uses an unsupported compression method (${method})`, path);

  const zip64 = readZip64Extra(extraBytes);
  if (zip64) {
    let i = 0;
    if (usize === MAX_UINT32) usize = Number(zip64[i++]);
    if (csize === MAX_UINT32) csize = Number(zip64[i++]);
    if (localOffset === MAX_UINT32) localOffset = Number(zip64[i++]);
  }

  if (localOffset + 30 > archive.length || view.getUint32(localOffset, true) !== LOCAL_SIGNATURE) {
    fail("its local file header is missing or corrupt", path);
  }
  const localNameLength = view.getUint16(localOffset + 26, true);
  const localExtraLength = view.getUint16(localOffset + 28, true);
  const localNameStart = localOffset + 30;
  if (localNameStart + localNameLength > archive.length)
    fail("its local file header is corrupt", path);
  if (!equals(archive.subarray(localNameStart, localNameStart + localNameLength), nameBytes)) {
    fail("its local file header has a different name than the central directory", path);
  }

  const dataStart = localNameStart + localNameLength + localExtraLength;
  const dataEnd = dataStart + csize;
  if (dataEnd > archive.length) fail("is truncated: the archive ends before its data does", path);

  const modified = readExtendedTimestamp(extraBytes) ?? fromDosDateTime(date, time);
  return { entry: { path, size: usize, modified, method, crc, dataStart, dataEnd }, recordLength };
}

function parse(archive: Uint8Array, maxSize: number): ZipFile[] {
  const { offset, count } = findCentralDirectory(archive);
  const entries: Parsed[] = [];
  let at = offset;
  for (let i = 0; i < count; i++) {
    const { entry, recordLength } = parseEntry(archive, at);
    at += recordLength;
    if (entry) entries.push(entry);
  }

  const seen = new Set<string>();
  for (const entry of entries) {
    if (seen.has(entry.path)) fail("path is repeated in the archive", entry.path);
    seen.add(entry.path);
  }

  const byDataStart = [...entries].sort((a, b) => a.dataStart - b.dataStart);
  for (let i = 1; i < byDataStart.length; i++) {
    if (byDataStart[i]!.dataStart < byDataStart[i - 1]!.dataEnd)
      fail("entries overlap", byDataStart[i]!.path);
  }

  const budget: Budget = { maxSize, left: maxSize };
  return entries.map((entry) => ({
    path: entry.path,
    size: entry.size,
    modified: entry.modified,
    bytes: () => unpack(archive, entry, budget),
  }));
}

/** The number of bytes that one archive can still unpack. All entries share the budget. */
interface Budget {
  readonly maxSize: number;
  left: number;
}

function unpack(
  archive: Uint8Array,
  entry: Parsed,
  budget: Budget,
): AsyncResult<Uint8Array<ArrayBuffer>, ZipError> {
  return Result.fromAsync(async () => {
    // Subtract before the first await, so concurrent `bytes()` calls cannot spend the same budget. The
    // declared size is safe to count, because unpacking stops at that size. The negation also rejects NaN.
    if (!(entry.size <= budget.left)) {
      return ZipError.fail({
        message: `Zip.read: ${entry.path} takes the archive past its ${budget.maxSize} byte limit (maxSize)`,
        path: entry.path,
      });
    }
    budget.left -= entry.size;
    const raw = archive.subarray(entry.dataStart, entry.dataEnd);
    let out: Uint8Array<ArrayBuffer>;
    if (entry.method === METHOD_STORED) {
      if (raw.length !== entry.size) {
        return ZipError.fail({
          message: `Zip.read: ${entry.path} declared ${entry.size} bytes but holds ${raw.length}`,
          path: entry.path,
        });
      }
      out = raw.slice() as Uint8Array<ArrayBuffer>;
    } else {
      const decompressed = await decompress(raw, "deflate-raw", { maxSize: entry.size });
      if (!decompressed.ok) {
        return ZipError.fail({
          message: `Zip.read: ${entry.path} did not decompress: ${decompressed.error.message}`,
          path: entry.path,
          cause: decompressed.error,
        });
      }
      out = decompressed.value;
    }
    if (out.length !== entry.size) {
      return ZipError.fail({
        message: `Zip.read: ${entry.path} declared ${entry.size} bytes but unpacked to ${out.length}`,
        path: entry.path,
      });
    }
    if (crc32(out) >>> 0 !== entry.crc) {
      return ZipError.fail({
        message: `Zip.read: ${entry.path} failed its CRC-32 check`,
        path: entry.path,
      });
    }
    return Result.ok(out);
  });
}

/**
 * Read the list of files in an archive from its central directory. `read` checks the local headers against the
 * central directory, but unpacks no data. It skips directory entries. It reads names as UTF-8, so non-ASCII names
 * in another encoding contain U+FFFD.
 *
 * `read` fails with a `ZipError` for one of these:
 *
 * - a truncated or malformed archive
 * - an encrypted entry or an unsupported compression method
 * - an invalid or repeated path
 * - entries that overlap
 *
 * @param options - `maxSize` is the total number of bytes that the archive can unpack to. Default: 33,554,432
 *   (32 MiB). Each `bytes()` call counts, also a second call for one file. A call that would pass the limit gives
 *   a `ZipError`.
 *
 * @example
 * ```ts
 * for (const file of yield* Zip.read(upload, { maxSize: 5_000_000 })) {
 *   if (file.path.endsWith(".xml")) invoices.push(yield* file.bytes());
 * }
 * ```
 */
export function read(
  archive: Uint8Array,
  options: { readonly maxSize?: number } = {},
): Result<ZipFile[], ZipError> {
  return Result.try(() => parse(archive, options.maxSize ?? DEFAULT_MAX_SIZE), asZipError);
}
