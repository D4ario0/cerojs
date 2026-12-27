/** Random bytes. Every platform has `getRandomValues`, also a page served over HTTP. */
export function random(size: number): Uint8Array<ArrayBuffer> {
  const out = new Uint8Array(size);
  // The platform gives at most 65,536 bytes per call.
  for (let at = 0; at < size; at += 65_536)
    globalThis.crypto.getRandomValues(out.subarray(at, at + 65_536));
  return out;
}
