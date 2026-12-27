import { inflateSync } from "node:zlib";
import { expect } from "vite-plus/test";
import { Checksum } from "cerojs/encoding";

/** Reads a PNG of 8 bit RGBA, or with a palette, and checks its parts. */
export function readPng(bytes: Uint8Array) {
  expect([...bytes.subarray(0, 8)]).toEqual([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]);
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.length);
  const chunks: Record<string, Uint8Array> = {};
  for (let at = 8; at < bytes.length;) {
    const length = view.getUint32(at);
    const body = bytes.subarray(at + 4, at + 8 + length);
    expect(view.getUint32(at + 8 + length)).toBe(Checksum.crc32(body));
    chunks[String.fromCharCode(...body.subarray(0, 4))] = body.slice(4);
    at += 12 + length;
  }
  const header = new DataView(chunks.IHDR!.buffer);
  const [width, height, depth, color] = [
    header.getUint32(0),
    header.getUint32(4),
    header.getUint8(8),
    header.getUint8(9),
  ];
  const [bits, near] = color === 6 ? [32, 4] : [depth, 1];
  const stride = Math.ceil((width * bits) / 8);
  const raw = inflateSync(chunks.IDAT!);
  expect(raw.length).toBe((stride + 1) * height);
  const filters = new Set<number>();
  const rgba: number[] = [];
  let previous = new Uint8Array(stride);
  for (let y = 0; y < height; y++) {
    const [filter, ...line] = raw.subarray(y * (stride + 1), (y + 1) * (stride + 1));
    filters.add(filter!);
    const row = new Uint8Array(stride);
    for (let i = 0; i < stride; i++) {
      const [a, b, c] = [row[i - near] ?? 0, previous[i]!, previous[i - near] ?? 0];
      const [pa, pb, pc] = [Math.abs(b - c), Math.abs(a - c), Math.abs(a + b - 2 * c)];
      row[i] =
        line[i]! + [0, a, b, (a + b) >> 1, pa <= pb && pa <= pc ? a : pb <= pc ? b : c][filter!]!;
    }
    previous = row;
    if (color === 6) rgba.push(...row);
    else
      for (let x = 0; x < width; x++) {
        const index =
          (row[Math.floor((x * depth) / 8)]! >> (8 - depth - ((x * depth) % 8))) & (2 ** depth - 1);
        rgba.push(...chunks.PLTE!.subarray(index * 3, index * 3 + 3), chunks.tRNS?.[index] ?? 255);
      }
  }
  return { width, height, depth, color, chunks: Object.keys(chunks), filters, rgba };
}
