/*!
 * Copyright (c) 2023 Paul Miller (paulmillr.com)
 * SPDX-License-Identifier: MIT OR Apache-2.0
 *
 * Ported from https://github.com/paulmillr/qr at 0ba1015452f42f9640c70c9fc171940b07902f6b
 * (MIT OR Apache-2.0; MIT chosen).
 */
/**
 * Choice of mode and data codeword assembly for the encoder.
 * @module
 */

import * as Utf8 from "../../encoding/utf8.ts";
import {
  ALPHANUMERIC,
  MODES,
  capacity,
  type EncodingType,
  type ErrorCorrection,
} from "./tables.ts";
import { rsCached, rsEcc } from "./reed-solomon.ts";

export function detectType(str: string): EncodingType {
  let type: EncodingType = "numeric";
  for (let i = 0; i < str.length; i++) {
    const v = ALNUM_VAL[str.charCodeAt(i)]!; // undefined past 127 -> byte
    if (!(v >= 0)) return "byte";
    if (v > 9) type = "alphanumeric";
  }
  return type;
}

// charCode -> alphanumeric value; -1 outside the Table 5 alphabet. Replaces
// a 45-char indexOf scan per character in the encode hot path.
const ALNUM_VAL: Int8Array = /* @__PURE__ */ (() => {
  const t = new Int8Array(128).fill(-1);
  for (let i = 0; i < ALPHANUMERIC.length; i++) t[ALPHANUMERIC.charCodeAt(i)] = i;
  return t;
})();

/** `undefined` when the text does not fit in this version. */
export function encodeSegments(
  ver: number,
  ecc: ErrorCorrection,
  type: EncodingType,
  text: string,
): Uint8Array | undefined {
  const cap = capacity(ver, ecc);
  const bytes = new Uint8Array(cap.capacity >>> 3);
  // MSB-first bit accumulator, flushed a byte at a time. Pushes are <= 16
  // bits and flushing keeps acc below 8 bits, so it never nears 32. Writes
  // past the end fall off the Uint8Array exactly like the old per-bit
  // writer's did; the overflow check below still sees the true bit count.
  let acc = 0;
  let accBits = 0;
  let bytePos = 0;
  const push = (value: number, len: number) => {
    acc = (acc << len) | value;
    for (accBits += len; accBits >= 8;) bytes[bytePos++] = (acc >>> (accBits -= 8)) & 0xff;
  };
  const info = MODES[type];
  const lengthBits = info[((ver + 7) / 17) | 0]!;
  const src = type === "byte" ? Utf8.encode(text) : text;
  const dataLen = src.length;
  if (dataLen >= 1 << lengthBits) return undefined;
  push(info[3]!, 4);
  push(dataLen, lengthBits!);
  if (type === "numeric") {
    for (let i = 0; i < dataLen; i += 3) {
      const n = Math.min(3, dataLen - i);
      push(Number(text.slice(i, i + n)), n * 3 + 1);
    }
  } else if (type === "alphanumeric") {
    for (let i = 0; i + 1 < dataLen; i += 2)
      push(ALNUM_VAL[text.charCodeAt(i)]! * 45 + ALNUM_VAL[text.charCodeAt(i + 1)]!, 11);
    if (dataLen & 1) push(ALNUM_VAL[text.charCodeAt(dataLen - 1)]!, 6);
  } else {
    for (let i = 0; i < dataLen; i++) push((src as Uint8Array)[i]!, 8);
  }
  let bitPos = bytePos * 8 + accBits;
  if (bitPos > cap.capacity) return undefined;
  if (accBits) bytes[bytePos] = (acc << (8 - accBits)) & 0xff;
  // Terminator/alignment zeros come from the flush; then pad codewords.
  bitPos += Math.min(4, cap.capacity - bitPos);
  if (bitPos & 7) bitPos += 8 - (bitPos & 7);
  for (let i = bitPos >>> 3, pad = 0; i < bytes.length; i++, pad ^= 1) bytes[i] = pad ? 0x11 : 0xec;
  // Split into RS blocks (short first), compute parity, interleave both.
  const { words, numBlocks, shortBlocks, blockLen } = cap;
  const rs = rsCached(words!);
  const blocks: Uint8Array[] = [];
  const eccs: Uint8Array[] = [];
  for (let i = 0, pos = 0; i < numBlocks!; i++) {
    const len = blockLen + (i < shortBlocks ? 0 : 1);
    blocks.push(bytes.subarray(pos, pos + len));
    eccs.push(rsEcc(blocks[i]!, rs.gen, rs.mul32));
    pos += len;
  }
  const res = new Uint8Array(bytes.length + words! * numBlocks!);
  let p = 0;
  for (let i = 0; i <= blockLen; i++) {
    for (const b of blocks) if (i < b.length) res[p++]! = b[i]!;
  }
  for (let i = 0; i < words!; i++) for (const e of eccs) res[p++]! = e[i]!;
  return res;
}

// Bytes of UTF-8 without encoding them. Lone surrogates become the three-byte replacement character.
export function utf8Length(str: string): number {
  let len = 0;
  for (let i = 0; i < str.length; i++) {
    const c = str.charCodeAt(i);
    len +=
      c < 0x80
        ? 1
        : c < 0x800
          ? 2
          : c >> 10 === 54 && str.charCodeAt(i + 1) >> 10 === 55
            ? (i++, 4)
            : 3;
  }
  return len;
}
