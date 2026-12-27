/**
 * 3DES (FIPS 46-3), only to open old `.p12` files. It is broken for anything new, and its table lookups
 * depend on the key, so do not use it where someone can time it. There is no encryption on purpose.
 */
import { nodeCrypto, type NativeOptions } from "../../_internal/node-crypto.ts";
import { concat } from "../../encoding/bytes.ts";
import { Result } from "../../result.ts";
import { decryptCbc } from "./cbc.ts";

// The tables are those of the standard: positions count from the most significant bit, starting at 1.
const INITIAL = [
  58, 50, 42, 34, 26, 18, 10, 2, 60, 52, 44, 36, 28, 20, 12, 4, 62, 54, 46, 38, 30, 22, 14, 6, 64,
  56, 48, 40, 32, 24, 16, 8, 57, 49, 41, 33, 25, 17, 9, 1, 59, 51, 43, 35, 27, 19, 11, 3, 61, 53,
  45, 37, 29, 21, 13, 5, 63, 55, 47, 39, 31, 23, 15, 7,
];
const KEY_BITS = [
  57, 49, 41, 33, 25, 17, 9, 1, 58, 50, 42, 34, 26, 18, 10, 2, 59, 51, 43, 35, 27, 19, 11, 3, 60,
  52, 44, 36, 63, 55, 47, 39, 31, 23, 15, 7, 62, 54, 46, 38, 30, 22, 14, 6, 61, 53, 45, 37, 29, 21,
  13, 5, 28, 20, 12, 4,
];
const ROUND_KEY_BITS = [
  14, 17, 11, 24, 1, 5, 3, 28, 15, 6, 21, 10, 23, 19, 12, 4, 26, 8, 16, 7, 27, 20, 13, 2, 41, 52,
  31, 37, 47, 55, 30, 40, 51, 45, 33, 48, 44, 49, 39, 56, 34, 53, 46, 42, 50, 36, 29, 32,
];
const ROTATIONS = [1, 1, 2, 2, 2, 2, 2, 2, 1, 2, 2, 2, 2, 2, 2, 1];
const PERMUTATION = [
  16, 7, 20, 21, 29, 12, 28, 17, 1, 15, 23, 26, 5, 18, 31, 10, 2, 8, 24, 14, 32, 27, 3, 9, 19, 13,
  30, 6, 22, 11, 4, 25,
];
/** The eight S-boxes, a hexadecimal digit per entry and 16 per row. */
const BOXES = [
  "e4d12fb83a6c59070f74e2d1a6cb953841e8d62bfc973a50fc8249175b3ea06d",
  "f18e6b34972dc05a3d47f28ec01a69b50e7ba4d158c6932fd8a13f42b67c05e9",
  "a09e63f51dc7b428d709346a285ecbf1d6498f30b12c5ae71ad069874fe3b52c",
  "7de3069a1285bc4fd8b56f03472c1ae9a690cb7df13e52843f06a1d8945bc72e",
  "2c417ab6853fd0e9eb2c47d150fa3986421bad78f9c5630eb8c71e2d6f09a453",
  "c1af92680d34e75baf427c9561de0b389ef528c3704a1db6432c95fabe17608d",
  "4b2ef08d3c975a61d0b7491ae35c2f8614bdc37eaf6805926bd814a7950fe23c",
  "d2846fb1a93e50c71fd8a374c56b0e927b419ce206adf35821e74a8dfc90356b",
];

interface Tables {
  /** Each S-box joined with the permutation that follows it. */
  readonly boxes: readonly Uint32Array[];
  readonly final: readonly number[];
}
let tables: Tables | undefined;

/** Made on first use, so importing this does no work. */
const load = (): Tables =>
  (tables ??= {
    boxes: BOXES.map((box, i) =>
      Uint32Array.from({ length: 64 }, (_, x) => {
        // The first and the last bit choose the row, and the four between them the column.
        const at = (((x & 32) >> 4) | (x & 1)) * 16 + ((x >> 1) & 15);
        const value = parseInt(box[at]!, 16) << (28 - 4 * i);
        return PERMUTATION.reduce((out, bit) => (out << 1) | ((value >>> (32 - bit)) & 1), 0);
      }),
    ),
    final: INITIAL.map((_, i) => INITIAL.indexOf(i + 1) + 1),
  });

/** 32 of the 64 bits of a block, moved as `table` says. */
function permute(table: readonly number[], start: number, high: number, low: number): number {
  let out = 0;
  for (let i = start; i < start + 32; i++) {
    const bit = table[i]! - 1;
    out = (out << 1) | (((bit < 32 ? high : low) >>> (31 - (bit & 31))) & 1);
  }
  return out;
}

/**
 * The 48 round keys as eight groups of 6 bits, in the order that decrypts. Encrypting goes forwards with
 * the first key, backwards with the second and forwards with the third.
 */
function schedule(key: Uint8Array): Uint8Array {
  const keys = new Uint8Array(48 * 8);
  for (let stage = 0; stage < 3; stage++) {
    const start = (stage * 8) % key.length; // with 16 bytes, the third key is the first
    let rotation = 0;
    for (let round = 0; round < 16; round++) {
      rotation += ROTATIONS[round]!;
      const at = 47 - (stage * 16 + (stage === 1 ? 15 - round : round));
      for (let i = 0; i < 48; i++) {
        const position = ROUND_KEY_BITS[i]! - 1;
        const half = position < 28 ? 0 : 28;
        const bit = KEY_BITS[half + ((position + rotation) % 28)]! - 1;
        const group = at * 8 + Math.floor(i / 6);
        keys[group] = (keys[group]! << 1) | ((key[start + (bit >> 3)]! >> (7 - (bit & 7))) & 1);
      }
    }
  }
  return keys;
}

interface NodeCiphers {
  createDecipheriv(
    algorithm: string,
    key: Uint8Array,
    iv: Uint8Array,
  ): { update(data: Uint8Array): Uint8Array; final(): Uint8Array };
}

/**
 * Decrypt 3DES-CBC with a key of 16 or 24 bytes and an `iv` of 8. The caller checks both. `undefined` is a
 * wrong key or damaged data. It uses `node:crypto` where that has 3DES.
 */
export function decryptTripleDes(
  key: Uint8Array,
  iv: Uint8Array,
  data: Uint8Array,
  { native = true }: NativeOptions = {},
): Uint8Array<ArrayBuffer> | undefined {
  const node = native ? nodeCrypto<NodeCiphers>() : undefined;
  if (node?.createDecipheriv) {
    // With 16 bytes, the third key is the first.
    const full = concat([key, key.subarray(0, 24 - key.length)]);
    // Some builds of OpenSSL do not have it. Only then use ours: a wrong key is an answer, not a reason to retry.
    const made = Result.try(() => node.createDecipheriv!("des-ede3-cbc", full, iv));
    full.fill(0);
    if (made.ok) return decryptNative(made.value, data);
  }
  return decryptOurs(key, iv, data);
}

function decryptNative(
  decipher: ReturnType<NodeCiphers["createDecipheriv"]>,
  data: Uint8Array,
): Uint8Array<ArrayBuffer> | undefined {
  const start = decipher.update(data);
  const end = Result.try(() => decipher.final());
  const plain = end.ok ? concat([start, end.value]) : undefined;
  start.fill(0); // it can hold a private key
  if (end.ok) end.value.fill(0);
  return plain;
}

function decryptOurs(
  key: Uint8Array,
  iv: Uint8Array,
  data: Uint8Array,
): Uint8Array<ArrayBuffer> | undefined {
  const { boxes, final } = load();
  const keys = schedule(key);
  const plain = decryptCbc(
    (view, offset) => {
      const high = view.getUint32(offset);
      const low = view.getUint32(offset + 4);
      let left = permute(INITIAL, 0, high, low);
      let right = permute(INITIAL, 32, high, low);
      for (let round = 0; round < 48; round++) {
        let next = left;
        for (let i = 0; i < 8; i++) {
          // Six bits of the right half: the four of this group and one more on each side.
          const shift = (27 - 4 * i) & 31;
          const bits = ((right >>> shift) | (right << (32 - shift))) & 63;
          next ^= boxes[i]![bits ^ keys[round * 8 + i]!]!;
        }
        left = right;
        right = next;
        // Each of the three stages ends by swapping the halves.
        if (round % 16 === 15) [left, right] = [right, left];
      }
      view.setUint32(offset, permute(final, 0, left, right));
      view.setUint32(offset + 4, permute(final, 32, left, right));
    },
    iv,
    data,
  );
  keys.fill(0);
  return plain;
}
