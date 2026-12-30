import type { NativeOptions } from "../../_internal/node-crypto.ts";
import { sha } from "./sha.ts";

export interface KdfOptions extends NativeOptions {
  readonly hash: "SHA-1" | "SHA-256";
  /** What the bytes are for. Each gives unrelated ones. */
  readonly purpose: "key" | "iv" | "mac";
  readonly salt: Uint8Array;
  readonly iterations: number;
  /** How many bytes to derive. */
  readonly length: number;
}

const IDS = { key: 1, iv: 2, mac: 3 };
const BLOCK = 64;

/** UTF-16, big-endian, ending in a zero character. Some files have no password at all, which is not `""`. */
function encode(password: string | null): Uint8Array {
  if (password === null) return new Uint8Array();
  const out = new Uint8Array(password.length * 2 + 2);
  for (let i = 0; i < password.length; i++) {
    const unit = password.charCodeAt(i);
    out[i * 2] = unit >> 8;
    out[i * 2 + 1] = unit;
  }
  return out;
}

/**
 * The key derivation of PKCS#12 (RFC 7292, appendix B), which neither Web Crypto nor `node:crypto` has. The
 * caller limits the iterations and the sizes. Clear the result after use. The boolean option `native` is
 * `false` by default and uses the TypeScript SHA. With `true`, the derivation uses the SHA of `node:crypto`
 * where that works.
 */
export function deriveKey(
  password: string | null,
  { hash, purpose, salt, iterations, length, native }: KdfOptions,
): Uint8Array<ArrayBuffer> {
  const digest = sha(hash, { native });
  const secret = encode(password);
  // A block with the purpose, then the salt and the password, each repeated to fill whole blocks.
  const fill = (size: number) => Math.ceil(size / BLOCK) * BLOCK;
  const saltEnd = BLOCK + fill(salt.length);
  const input = new Uint8Array(saltEnd + fill(secret.length)).fill(IDS[purpose], 0, BLOCK);
  for (let i = BLOCK; i < saltEnd; i++) input[i] = salt[(i - BLOCK) % salt.length]!;
  for (let i = saltEnd; i < input.length; i++) input[i] = secret[(i - saltEnd) % secret.length]!;

  const out = new Uint8Array(length);
  for (let at = 0; at < length;) {
    let round = digest(input);
    for (let i = 1; i < iterations; i++) round = digest(round);
    out.set(round.subarray(0, length - at), at);
    at += round.length;
    // For more bytes, add what came out, repeated, plus one, to each block after the first.
    if (at < length) {
      for (let block = BLOCK; block < input.length; block += BLOCK) {
        let carry = 1;
        for (let i = BLOCK - 1; i >= 0; i--) {
          carry += input[block + i]! + round[i % round.length]!;
          input[block + i] = carry;
          carry >>= 8;
        }
      }
    }
    round.fill(0);
  }
  input.fill(0);
  secret.fill(0);
  return out;
}
