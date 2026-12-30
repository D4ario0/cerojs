/** Constants and byte layouts shared by the writer and the reader. Internal to `encoding/zip`. */

export const LOCAL_SIGNATURE = 0x04034b50;
export const DATA_DESCRIPTOR_SIGNATURE = 0x08074b50;
export const CENTRAL_SIGNATURE = 0x02014b50;
export const EOCD_SIGNATURE = 0x06054b50;
export const ZIP64_EOCD_SIGNATURE = 0x06064b50;
export const ZIP64_LOCATOR_SIGNATURE = 0x07064b50;
export const ZIP64_EXTRA_ID = 0x0001;
export const EXTENDED_TIMESTAMP_ID = 0x5455;

export const METHOD_STORED = 0;
export const METHOD_DEFLATE = 8;

export const FLAG_DATA_DESCRIPTOR = 0x0008;
export const FLAG_UTF8 = 0x0800;
export const FLAG_ENCRYPTED = 0x0001;

/** The largest size or offset a plain (non-ZIP64) 32-bit field can hold. */
export const MAX_UINT32 = 0xffffffff;
// A value of exactly MAX_UINT32 in a 32-bit field means "see the ZIP64 extra field instead".
export const ZIP64_SENTINEL_32 = 0xffffffff;
export const ZIP64_SENTINEL_16 = 0xffff;

/** True when every UTF-16 code unit is ASCII: surrogate pairs for non-ASCII code points never are. */
export const isAscii = (text: string): boolean => /^[\x00-\x7f]*$/.test(text);

/** The reason why `path` is invalid for a ZIP entry, or `undefined` for a valid path. Does not check repeats. */
export function invalidPathReason(path: string): string | undefined {
  if (path.length === 0) return "empty path";
  if (path.includes("\\")) return "path has a backslash";
  if (path.includes("\0")) return "path has a NUL byte";
  if (path.startsWith("/")) return "path is absolute";
  if (/^[A-Za-z]:/.test(path)) return "path has a drive letter";
  if (path.split("/").includes("..")) return "path has a .. segment";
  return undefined;
}

/** DOS date and time fields, in UTC. DOS has no year before 1980. */
export function dosDateTime(date: Date): { readonly time: number; readonly date: number } {
  const year = Math.max(1980, date.getUTCFullYear());
  return {
    date: (((year - 1980) << 9) | ((date.getUTCMonth() + 1) << 5) | date.getUTCDate()) & 0xffff,
    time:
      ((date.getUTCHours() << 11) | (date.getUTCMinutes() << 5) | (date.getUTCSeconds() >> 1)) &
      0xffff,
  };
}

/** `yyyy-mm-dd hh:mm:ss` from DOS fields, with seconds rounded to the nearest even number. */
export function fromDosDateTime(date: number, time: number): Date {
  return new Date(
    Date.UTC(
      ((date >>> 9) & 0x7f) + 1980,
      ((date >>> 5) & 0x0f) - 1,
      date & 0x1f,
      (time >>> 11) & 0x1f,
      (time >>> 5) & 0x3f,
      (time & 0x1f) * 2,
    ),
  );
}

/** The extended timestamp extra field (`0x5455`), modification time only, in whole seconds. */
export function extendedTimestampExtra(date: Date): Uint8Array {
  const bytes = new Uint8Array(9);
  const view = new DataView(bytes.buffer);
  view.setUint16(0, EXTENDED_TIMESTAMP_ID, true);
  view.setUint16(2, 5, true);
  bytes[4] = 0x01; // mod time present
  view.setInt32(5, Math.floor(date.getTime() / 1000), true);
  return bytes;
}

/** The modification time from an extended timestamp extra field, when flag bit 0 is 1. */
export function readExtendedTimestamp(extra: Uint8Array): Date | undefined {
  for (const field of extraFields(extra)) {
    if (field.id !== EXTENDED_TIMESTAMP_ID || field.data.length < 5) continue;
    if (!(field.data[0]! & 0x01)) continue;
    const seconds = new DataView(
      field.data.buffer,
      field.data.byteOffset,
      field.data.byteLength,
    ).getInt32(1, true);
    return new Date(seconds * 1000);
  }
  return undefined;
}

/** Walk the TLV fields of an extra field block. Malformed data yields nothing rather than throwing. */
export function* extraFields(
  extra: Uint8Array,
): Generator<{ readonly id: number; readonly data: Uint8Array }> {
  const view = new DataView(extra.buffer, extra.byteOffset, extra.byteLength);
  let at = 0;
  while (at + 4 <= extra.length) {
    const id = view.getUint16(at, true);
    const size = view.getUint16(at + 2, true);
    if (at + 4 + size > extra.length) return;
    yield { id, data: extra.subarray(at + 4, at + 4 + size) };
    at += 4 + size;
  }
}

/** The ZIP64 extra field (id `0x0001`). Only the fields that overflowed their 32-bit header slot. */
export function zip64Extra(fields: readonly bigint[]): Uint8Array {
  const bytes = new Uint8Array(4 + fields.length * 8);
  const view = new DataView(bytes.buffer);
  view.setUint16(0, ZIP64_EXTRA_ID, true);
  view.setUint16(2, fields.length * 8, true);
  fields.forEach((value, i) => view.setBigUint64(4 + i * 8, value, true));
  return bytes;
}

/** The ZIP64 fields present in an extra field block, in header order: usize, csize, offset, disk. */
export function readZip64Extra(extra: Uint8Array): bigint[] | undefined {
  for (const field of extraFields(extra)) {
    if (field.id !== ZIP64_EXTRA_ID) continue;
    const view = new DataView(field.data.buffer, field.data.byteOffset, field.data.byteLength);
    const values: bigint[] = [];
    for (let at = 0; at + 8 <= field.data.length; at += 8) values.push(view.getBigUint64(at, true));
    return values;
  }
  return undefined;
}
