/**
 * Write pixels as a PNG image, without a canvas.
 *
 * So it also runs in Workers and Node, for a chart in an email or a label for a printer, with no native
 * library to install. It does not read images: in a browser, `createImageBitmap` does.
 *
 * @example
 * ```ts
 * import { Png } from "cerojs/encoding";
 *
 * const photo = yield* Png.encode(context.getImageData(0, 0, 200, 100));
 *
 * const white = [255, 255, 255, 255] as const;
 * const black = [0, 0, 0, 255] as const;
 * yield* Png.encodeIndexed({ width: 2, height: 1, palette: [white, black], pixels: new Uint8Array([0, 1]) });
 * ```
 * @module
 */

import { Result, type AsyncResult } from "../result.ts";
import { TaggedError } from "../tagged-error.ts";
import { concat } from "./bytes.ts";
import { crc32 } from "./checksum.ts";
import { compress } from "./compression.ts";
import { messageOf } from "./not-writable.ts";
import { encode as utf8 } from "./utf8.ts";

/** The pixels do not match the size or the palette, or the runtime cannot compress. */
export class PngError
  extends /* @__PURE__ */ TaggedError("PngError")<{
    message: string;
    cause?: unknown;
  }> {}

/** The checks throw, and this is where that ends. */
const writing = <T>(run: () => Promise<T>): AsyncResult<T, PngError> =>
  Result.try(run, (cause: unknown) =>
    PngError.is(cause)
      ? cause
      : PngError.make({ message: `Could not write the PNG: ${messageOf(cause)}`, cause }),
  ) as AsyncResult<T, PngError>;

/** Row by row from the top left, with 4 bytes for each pixel: red, green, blue and alpha. An `ImageData` is one. */
export interface Image {
  readonly width: number;
  readonly height: number;
  readonly data: Uint8Array | Uint8ClampedArray;
}

/** From 0 to 255 each. An alpha of 255 is opaque. */
export type Rgba = readonly [red: number, green: number, blue: number, alpha: number];

/** Row by row from the top left, with one byte for each pixel: the position of its color in `palette`. */
export interface IndexedImage {
  readonly width: number;
  readonly height: number;
  /** From 1 to 256 colors. */
  readonly palette: readonly Rgba[];
  readonly pixels: Uint8Array;
}

const SIGNATURE = [0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a];
const MAX_SIDE = 0x7fffffff;
const RGBA = 6;
const INDEXED = 3;

function check(ok: boolean, operation: string, expected: string): asserts ok {
  if (!ok) throw PngError.make({ message: `${operation}: expected ${expected}` });
}

function checkSize(
  operation: string,
  width: number,
  height: number,
  name: string,
  length: number,
  perPixel: number,
) {
  for (const side of [width, height]) {
    check(
      Number.isInteger(side) && side >= 1 && side <= MAX_SIDE,
      operation,
      `sides from 1 to ${MAX_SIDE}, got ${width}x${height}`,
    );
  }
  const expected = width * height * perPixel;
  check(
    length === expected,
    operation,
    `${name} of ${expected} bytes for ${width}x${height}, got ${length}`,
  );
}

const uint32 = (value: number) => {
  const out = new Uint8Array(4);
  new DataView(out.buffer).setUint32(0, value);
  return out;
};

function chunk(type: string, data: Uint8Array) {
  const name = utf8(type);
  return concat([uint32(data.length), name, data, uint32(crc32(data, crc32(name)))]);
}

async function file(
  width: number,
  height: number,
  depth: number,
  color: number,
  colors: Uint8Array[],
  rows: Uint8Array,
) {
  // The last three: deflate, a filter for each row, not interlaced.
  const header = concat([uint32(width), uint32(height), new Uint8Array([depth, color, 0, 0, 0])]);
  const packed = await compress(rows, "deflate");
  if (!packed.ok) throw packed.error;
  return concat([
    new Uint8Array(SIGNATURE),
    chunk("IHDR", header),
    ...colors,
    chunk("IDAT", packed.value),
    chunk("IEND", new Uint8Array()),
  ]);
}

function paeth(left: number, up: number, corner: number) {
  const estimate = left + up - corner;
  const [a, b, c] = [
    Math.abs(estimate - left),
    Math.abs(estimate - up),
    Math.abs(estimate - corner),
  ];
  return a <= b && a <= c ? left : b <= c ? up : corner;
}

/**
 * Write each row as its difference with what is around it, which compresses better. Of the five ways, it
 * takes the one with the smallest total, as the PNG specification suggests.
 */
function filterRows(data: Image["data"], width: number, height: number) {
  const stride = width * 4;
  const out = new Uint8Array((stride + 1) * height);
  const lines = Array.from({ length: 5 }, () => new Uint8Array(stride));
  for (let y = 0; y < height; y++) {
    const row = y * stride;
    let best = 0;
    let bestTotal = Infinity;
    for (let filter = 0; filter < 5; filter++) {
      const line = lines[filter]!;
      let total = 0;
      // One that already lost stops early. The winner is always complete.
      for (let i = 0; i < stride && total < bestTotal; i++) {
        const left = i >= 4 ? data[row + i - 4]! : 0;
        const up = y > 0 ? data[row + i - stride]! : 0;
        const corner = i >= 4 && y > 0 ? data[row + i - stride - 4]! : 0;
        const near =
          filter === 0
            ? 0
            : filter === 1
              ? left
              : filter === 2
                ? up
                : filter === 3
                  ? (left + up) >> 1
                  : paeth(left, up, corner);
        const value = (data[row + i]! - near) & 0xff;
        line[i] = value;
        total += value < 128 ? value : 256 - value;
      }
      if (total < bestTotal) [best, bestTotal] = [filter, total];
    }
    out[row + y] = best;
    out.set(lines[best]!, row + y + 1);
  }
  return out;
}

/**
 * Write an image with any number of colors, for photos and canvases.
 * `data` has to be of the size that
 * `width` and `height` say.
 */
export const encode = ({
  width,
  height,
  data,
}: Image): AsyncResult<Uint8Array<ArrayBuffer>, PngError> =>
  writing(async () => {
    checkSize("Png.encode", width, height, "data", data.length, 4);
    return file(width, height, 8, RGBA, [], filterRows(data, width, height));
  });

/**
 * Write an image of up to 256 colors, with as few bits for each pixel as they need: 1 for two colors, as in
 * a QR code, then 2, 4 or 8.
 *
 * `pixels` has to be of the size that `width` and `height` say, and use only colors that `palette` has.
 */
export const encodeIndexed = (
  image: IndexedImage,
): AsyncResult<Uint8Array<ArrayBuffer>, PngError> => writing(() => indexed(image));

async function indexed({
  width,
  height,
  palette,
  pixels,
}: IndexedImage): Promise<Uint8Array<ArrayBuffer>> {
  const operation = "Png.encodeIndexed";
  checkSize(operation, width, height, "pixels", pixels.length, 1);
  check(
    palette.length >= 1 && palette.length <= 256,
    operation,
    `a palette of 1 to 256 colors, got ${palette.length}`,
  );
  for (const color of palette) {
    check(
      color.length === 4 &&
        color.every((part) => Number.isInteger(part) && part >= 0 && part <= 255),
      operation,
      `colors of four integers from 0 to 255, got [${color.join(", ")}]`,
    );
  }

  const depth = palette.length <= 2 ? 1 : palette.length <= 4 ? 2 : palette.length <= 16 ? 4 : 8;
  const perByte = 8 / depth;
  const stride = Math.ceil(width / perByte);
  // Each row starts with a 0: a palette compresses best without a filter.
  const rows = new Uint8Array((stride + 1) * height);
  for (let y = 0; y < height; y++) {
    const start = y * (stride + 1) + 1;
    for (let x = 0; x < width; x++) {
      const index = pixels[y * width + x]!;
      if (index >= palette.length)
        check(false, operation, `one of ${palette.length} colors at (${x}, ${y}), got ${index}`);
      rows[start + Math.floor(x / perByte)]! |= index << (8 - depth * (1 + (x % perByte)));
    }
  }

  const colors = [chunk("PLTE", new Uint8Array(palette.flatMap((color) => color.slice(0, 3))))];
  // Colors after the last transparent one are opaque without saying so.
  const alphas = palette
    .slice(0, palette.findLastIndex((color) => color[3] < 255) + 1)
    .map((color) => color[3]);
  if (alphas.length > 0) colors.push(chunk("tRNS", new Uint8Array(alphas)));
  return file(width, height, depth, INDEXED, colors, rows);
}
