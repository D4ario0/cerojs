/**
 * Non-cryptographic checksums for catching accidental corruption, the kind that PNG, gzip and ZIP carry
 * inside.
 *
 * A file that was cut during an upload looks like any other until someone opens it, and a checksum tells
 * before. They also place a key: the same customer always lands in the same one of 16 shards.
 *
 * None of these resist tampering: anyone can change data and recompute one. Fingerprint content or
 * authenticate it with SHA-256 or a MAC instead, and use SHA-256 for a persisted id.
 *
 * @example
 * ```ts
 * import { Checksum, Utf8 } from "cerojs/encoding";
 *
 * Checksum.crc32(Utf8.encode("123456789")); // 0xcbf43926
 * Checksum.fnv1a("empresa-42") % 16; // a shard from 0 to 15
 * ```
 * @module
 */

import { encode as utf8 } from "./utf8.ts";

/**
 * A slicing-by-16 CRC-32 table: 256 entries for one byte, times 16 for how many bytes a row of the fast
 * path folds in at once. Ported from Effect (`effect/encoding/Crc32`, MIT, Copyright (c) 2023 Effectful
 * Technologies Inc., see NOTICE), which credits the technique to Stephan Brumme's `slicing-by-8/16`.
 */
function makeTable(polynomial: number): Int32Array {
  const table = new Int32Array(16 * 256);
  for (let n = 0; n < 256; n++) {
    let c = n;
    for (let k = 0; k < 8; k++) c = c & 1 ? polynomial ^ (c >>> 1) : c >>> 1;
    table[n] = c;
  }
  for (let n = 0; n < 256; n++) {
    let c = table[n]!;
    for (let k = 1; k < 16; k++) {
      c = table[c & 0xff]! ^ (c >>> 8);
      table[k * 256 + n] = c;
    }
  }
  return table;
}

const littleEndian = /* @__PURE__ */ (() => new Uint8Array(new Uint32Array([1]).buffer)[0] === 1)();

/**
 * Update a running CRC with `bytes`, folding in 16 bytes (4 words) at a time where the host is
 * little-endian and the chunk is long enough to be worth aligning for. Ported from Effect alongside
 * {@link makeTable}.
 */
function update(table: Int32Array, previous: number, bytes: Uint8Array): number {
  let c = ~previous;
  let i = 0;
  const { length } = bytes;
  if (littleEndian && length >= 64) {
    for (; (bytes.byteOffset + i) & 3; i++) c = table[(c ^ bytes[i]!) & 0xff]! ^ (c >>> 8);
    const count = Math.floor((length - i) / 16) * 4;
    const words = new Int32Array(bytes.buffer, bytes.byteOffset + i, count);
    for (let j = 0; j < count; j += 4) {
      const a = c ^ words[j]!;
      const b = words[j + 1]!;
      const d = words[j + 2]!;
      const e = words[j + 3]!;
      c =
        table[3840 + (a & 0xff)]! ^
        table[3584 + ((a >>> 8) & 0xff)]! ^
        table[3328 + ((a >>> 16) & 0xff)]! ^
        table[3072 + (a >>> 24)]! ^
        table[2816 + (b & 0xff)]! ^
        table[2560 + ((b >>> 8) & 0xff)]! ^
        table[2304 + ((b >>> 16) & 0xff)]! ^
        table[2048 + (b >>> 24)]! ^
        table[1792 + (d & 0xff)]! ^
        table[1536 + ((d >>> 8) & 0xff)]! ^
        table[1280 + ((d >>> 16) & 0xff)]! ^
        table[1024 + (d >>> 24)]! ^
        table[768 + (e & 0xff)]! ^
        table[512 + ((e >>> 8) & 0xff)]! ^
        table[256 + ((e >>> 16) & 0xff)]! ^
        table[e >>> 24]!;
    }
    i += count * 4;
  } else {
    for (; i + 16 <= length; i += 16) {
      const a =
        c ^ (bytes[i]! | (bytes[i + 1]! << 8) | (bytes[i + 2]! << 16) | (bytes[i + 3]! << 24));
      c =
        table[3840 + (a & 0xff)]! ^
        table[3584 + ((a >>> 8) & 0xff)]! ^
        table[3328 + ((a >>> 16) & 0xff)]! ^
        table[3072 + (a >>> 24)]! ^
        table[2816 + bytes[i + 4]!]! ^
        table[2560 + bytes[i + 5]!]! ^
        table[2304 + bytes[i + 6]!]! ^
        table[2048 + bytes[i + 7]!]! ^
        table[1792 + bytes[i + 8]!]! ^
        table[1536 + bytes[i + 9]!]! ^
        table[1280 + bytes[i + 10]!]! ^
        table[1024 + bytes[i + 11]!]! ^
        table[768 + bytes[i + 12]!]! ^
        table[512 + bytes[i + 13]!]! ^
        table[256 + bytes[i + 14]!]! ^
        table[bytes[i + 15]!]!;
    }
  }
  for (; i < length; i++) c = table[(c ^ bytes[i]!) & 0xff]! ^ (c >>> 8);
  return ~c >>> 0;
}

let crcTable: Int32Array | undefined;
let crcCTable: Int32Array | undefined;

/**
 * CRC-32 (ISO-HDLC), the variant in PNG, gzip and ZIP, as an unsigned 32-bit integer.
 *
 * @param previous - The result of a prior call, to continue the checksum over bytes split into pieces.
 *
 * @example
 * ```ts
 * const whole = Checksum.crc32(bytes);
 * const parts = Checksum.crc32(bytes.subarray(5), Checksum.crc32(bytes.subarray(0, 5)));
 * whole === parts; // true
 * ```
 */
export const crc32 = (bytes: Uint8Array, previous = 0): number => {
  crcTable ??= makeTable(0xedb88320);
  return update(crcTable, previous, bytes);
};

/** CRC-32C (Castagnoli), used by iSCSI, SCTP and some storage formats, as an unsigned 32-bit integer. */
export const crc32c = (bytes: Uint8Array, previous = 0): number => {
  crcCTable ??= makeTable(0x82f63b78);
  return update(crcCTable, previous, bytes);
};

/**
 * FNV-1a, 32-bit only: good for a shard or bucket number, not for a hash table that sees adversarial
 * input. A string hashes as UTF-8.
 *
 * @param previous - The result of a prior call, to continue the hash over pieces.
 */
export const fnv1a = (data: string | Uint8Array, previous = 0x811c9dc5): number => {
  const bytes = typeof data === "string" ? utf8(data) : data;
  let hash = previous;
  for (let i = 0; i < bytes.length; i++) {
    hash = Math.imul(hash ^ bytes[i]!, 0x01000193);
  }
  return hash >>> 0;
};
