/** Decrypts in place the 8 bytes at `offset`. */
export type DecryptBlock = (data: DataView, offset: number) => void;

/**
 * Undo CBC and the PKCS#7 padding of a cipher with blocks of 8 bytes. It gives `undefined` for data of a
 * wrong length or with bad padding, which is what a wrong key looks like.
 */
export function decryptCbc(
  decryptBlock: DecryptBlock,
  iv: Uint8Array,
  data: Uint8Array,
): Uint8Array<ArrayBuffer> | undefined {
  if (data.length === 0 || data.length % 8) return undefined;
  const out = new Uint8Array(data);
  const view = new DataView(out.buffer);
  for (let at = 0; at < out.length; at += 8) {
    decryptBlock(view, at);
    for (let i = 0; i < 8; i++) out[at + i]! ^= at === 0 ? iv[i]! : data[at - 8 + i]!;
  }
  const padding = out.at(-1)!;
  const end = out.length - padding;
  const valid = padding >= 1 && padding <= 8 && out.subarray(end).every((byte) => byte === padding);
  const plain = valid ? out.slice(0, end) : undefined;
  out.fill(0); // it can hold a private key
  return plain;
}
