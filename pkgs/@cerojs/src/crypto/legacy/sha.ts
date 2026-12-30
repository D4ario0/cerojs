/**
 * SHA-1 and SHA-256 (FIPS 180-4) without a promise, for the key derivation of `.p12` files. That derivation
 * hashes 20 or 32 bytes thousands of times, and one `await` per hash is too slow. For other uses, use `Hash`.
 */
import { nodeCrypto, type NativeOptions } from "../../_internal/node-crypto.ts";
import { Result } from "../../result.ts";

// All calls share this working memory. They are synchronous, so they cannot overlap. Allocating it for each
// hash took most of the time.
const w = /* @__PURE__ */ new Int32Array(80);
const state = /* @__PURE__ */ new Int32Array(8);

/** Hash into `state` the block of 64 bytes in the first 16 numbers of `w`. */
type Compress = () => void;

const rotate = (x: number, bits: number): number => (x << bits) | (x >>> (32 - bits));

const compress1: Compress = () => {
  for (let i = 16; i < 80; i++) w[i] = rotate(w[i - 3]! ^ w[i - 8]! ^ w[i - 14]! ^ w[i - 16]!, 1);
  let a = state[0]!,
    b = state[1]!,
    c = state[2]!,
    d = state[3]!,
    e = state[4]!;
  for (let i = 0; i < 80; i++) {
    let mixed: number;
    if (i < 20) mixed = ((b & c) | (~b & d)) + 0x5a827999;
    else if (i < 40) mixed = (b ^ c ^ d) + 0x6ed9eba1;
    else if (i < 60) mixed = ((b & c) | (b & d) | (c & d)) - 0x70e44324;
    else mixed = (b ^ c ^ d) - 0x359d3e2a;
    const next = (rotate(a, 5) + ((mixed + e) | 0) + w[i]!) | 0;
    e = d;
    d = c;
    c = rotate(b, 30);
    b = a;
    a = next;
  }
  state[0]! += a;
  state[1]! += b;
  state[2]! += c;
  state[3]! += d;
  state[4]! += e;
};

const K = /* @__PURE__ */ Int32Array.of(
  0x428a2f98,
  0x71374491,
  0xb5c0fbcf,
  0xe9b5dba5,
  0x3956c25b,
  0x59f111f1,
  0x923f82a4,
  0xab1c5ed5,
  0xd807aa98,
  0x12835b01,
  0x243185be,
  0x550c7dc3,
  0x72be5d74,
  0x80deb1fe,
  0x9bdc06a7,
  0xc19bf174,
  0xe49b69c1,
  0xefbe4786,
  0x0fc19dc6,
  0x240ca1cc,
  0x2de92c6f,
  0x4a7484aa,
  0x5cb0a9dc,
  0x76f988da,
  0x983e5152,
  0xa831c66d,
  0xb00327c8,
  0xbf597fc7,
  0xc6e00bf3,
  0xd5a79147,
  0x06ca6351,
  0x14292967,
  0x27b70a85,
  0x2e1b2138,
  0x4d2c6dfc,
  0x53380d13,
  0x650a7354,
  0x766a0abb,
  0x81c2c92e,
  0x92722c85,
  0xa2bfe8a1,
  0xa81a664b,
  0xc24b8b70,
  0xc76c51a3,
  0xd192e819,
  0xd6990624,
  0xf40e3585,
  0x106aa070,
  0x19a4c116,
  0x1e376c08,
  0x2748774c,
  0x34b0bcb5,
  0x391c0cb3,
  0x4ed8aa4a,
  0x5b9cca4f,
  0x682e6ff3,
  0x748f82ee,
  0x78a5636f,
  0x84c87814,
  0x8cc70208,
  0x90befffa,
  0xa4506ceb,
  0xbef9a3f7,
  0xc67178f2,
);

const compress256: Compress = () => {
  for (let i = 16; i < 64; i++) {
    const x = w[i - 15]!;
    const y = w[i - 2]!;
    w[i] =
      (w[i - 16]! +
        w[i - 7]! +
        (rotate(x, 25) ^ rotate(x, 14) ^ (x >>> 3)) +
        (rotate(y, 15) ^ rotate(y, 13) ^ (y >>> 10))) |
      0;
  }
  let a = state[0]!,
    b = state[1]!,
    c = state[2]!,
    d = state[3]!,
    e = state[4]!,
    f = state[5]!,
    g = state[6]!,
    h = state[7]!;
  for (let i = 0; i < 64; i++) {
    const t1 =
      (h + (rotate(e, 26) ^ rotate(e, 21) ^ rotate(e, 7)) + ((e & f) ^ (~e & g)) + K[i]! + w[i]!) |
      0;
    const t2 =
      ((rotate(a, 30) ^ rotate(a, 19) ^ rotate(a, 10)) + ((a & b) ^ (a & c) ^ (b & c))) | 0;
    h = g;
    g = f;
    f = e;
    e = (d + t1) | 0;
    d = c;
    c = b;
    b = a;
    a = (t1 + t2) | 0;
  }
  state[0]! += a;
  state[1]! += b;
  state[2]! += c;
  state[3]! += d;
  state[4]! += e;
  state[5]! += f;
  state[6]! += g;
  state[7]! += h;
};

function hash(
  compress: Compress,
  start: readonly number[],
  data: Uint8Array,
): Uint8Array<ArrayBuffer> {
  state.set(start);
  const { length } = data;
  // The data, a one bit, zeros, and the length in bits in the last 8 bytes of a block.
  const blocks = Math.ceil((length + 9) / 64);
  for (let block = 0; block < blocks; block++) {
    for (let i = 0; i < 16; i++) {
      const at = block * 64 + i * 4;
      if (at + 4 <= length)
        w[i] = (data[at]! << 24) | (data[at + 1]! << 16) | (data[at + 2]! << 8) | data[at + 3]!;
      else if (at > length) w[i] = 0;
      else {
        w[i] = 0x80 << (24 - 8 * (length - at));
        for (let j = at; j < length; j++) w[i]! |= data[j]! << (24 - 8 * (j - at));
      }
    }
    if (block === blocks - 1) {
      w[14] = Math.floor(length / 2 ** 29);
      w[15] = length << 3;
    }
    compress();
  }
  const out = new Uint8Array(start.length * 4);
  for (let i = 0; i < out.length; i++) out[i] = state[i >> 2]! >>> (24 - 8 * (i & 3));
  // What was hashed can come from a password.
  w.fill(0);
  state.fill(0);
  return out;
}

const ours = {
  "SHA-1": (data: Uint8Array) =>
    hash(compress1, [0x67452301, 0xefcdab89, 0x98badcfe, 0x10325476, 0xc3d2e1f0], data),
  "SHA-256": (data: Uint8Array) =>
    hash(
      compress256,
      [
        0x6a09e667, 0xbb67ae85, 0x3c6ef372, 0xa54ff53a, 0x510e527f, 0x9b05688c, 0x1f83d9ab,
        0x5be0cd19,
      ],
      data,
    ),
};

export type Sha = (data: Uint8Array) => Uint8Array;

interface NodeHash {
  /** In Node since 20.12. It skips the object that `createHash` makes. */
  hash(algorithm: string, data: Uint8Array, encoding: "buffer"): Uint8Array;
}

/**
 * Return the hash function. The boolean option `native` is `false` by default and gives the TypeScript code.
 * With `true`, it gives `node:crypto` where that works. For thousands of short hashes, `node:crypto` took twice
 * as long in Node and four times as long in Workers.
 */
export function sha(algorithm: keyof typeof ours, { native = false }: NativeOptions = {}): Sha {
  const node = native ? nodeCrypto<NodeHash>() : undefined;
  const digest: Sha = (data) => node!.hash!(algorithm, data, "buffer");
  // Some builds of OpenSSL refuse SHA-1.
  return node?.hash && Result.try(() => digest(new Uint8Array())).ok ? digest : ours[algorithm];
}
