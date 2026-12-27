import { inflateSync } from "node:zlib";

/** The pixels of a PNG of 1 bit, and its colors. */
export function pixels(png: Uint8Array) {
  const image = Buffer.from(png);
  const chunk = (name: string) => {
    const at = image.indexOf(name);
    return at < 0 ? [] : [...image.subarray(at + 4, at + 4 + image.readUInt32BE(at - 4))];
  };
  const [width, height] = [image.readUInt32BE(16), image.readUInt32BE(20)];
  const raw = inflateSync(Buffer.from(chunk("IDAT")));
  const stride = Math.ceil(width / 8) + 1;
  const dark = (x: number, y: number) =>
    ((raw[y * stride + 1 + (x >> 3)]! >> (7 - (x & 7))) & 1) === 1;
  return { width, height, dark, palette: chunk("PLTE"), alpha: chunk("tRNS") };
}

/** Two rows of modules from each line of block characters. */
export const blocks = (text: string) =>
  text
    .split("\n")
    .flatMap((line) => ["█▀", "█▄"].map((on) => [...line].map((char) => on.includes(char))));
