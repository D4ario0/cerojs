/**
 * Write pixels as a PNG image, without a canvas.
 *
 * `Png` also runs in Workers and Node, with no native library to install. Use it for a chart in an email or a
 * label for a printer. `Png` does not read images. In a browser, use `createImageBitmap` for that.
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

/** The size, the pixel data or the palette is invalid, or the runtime cannot compress. */
export class PngError
  extends /* @__PURE__ */ TaggedError("PngError")<{
    message: string;
    cause?: unknown;
  }> {}

/** Catch what the checks throw, and return it as a `PngError`. */
const writing = <T>(run: () => Promise<T>): AsyncResult<T, PngError> =>
  Result.try(run, (cause: unknown) =>
    PngError.is(cause)
      ? cause
      : PngError.make({ message: `Could not write the PNG: ${messageOf(cause)}`, cause }),
  ) as AsyncResult<T, PngError>;

/**
 * An image with 4 bytes for each pixel: red, green, blue and alpha. `data` holds the pixels row by row from the
 * top left. A canvas `ImageData` is a valid `Image`.
 */
export interface Image {
  readonly width: number;
  readonly height: number;
  readonly data: Uint8Array | Uint8ClampedArray;
}

/** A color. Each part is an integer from 0 to 255. An alpha of 255 is opaque. */
export type Rgba = readonly [red: number, green: number, blue: number, alpha: number];

/**
 * An image with one byte for each pixel: the index of the pixel color in `palette`. `pixels` holds the pixels row
 * by row from the top left.
 */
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
 * Write each row as differences from neighboring pixels, which compresses better. For each row, use the PNG
 * filter, of five, that gives the smallest sum, as the PNG specification suggests.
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
      // Stop a filter as soon as its sum reaches the best sum. The best filter always runs to the end.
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
 * Write an image with any number of colors, such as a photo or a canvas. `data` needs 4 bytes for each of the
 * `width` times `height` pixels.
 *
 * `encode` fails with a `PngError` for one of these:
 *
 * - a `width` or `height` that is not an integer from 1 to 2147483647
 * - `data` with the wrong length
 * - a runtime that cannot compress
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
 * Write an image with at most 256 colors. The palette size sets the bits for each pixel: 1, 2, 4 or 8. Two
 * colors, as in a QR code, need 1 bit.
 *
 * `pixels` needs one byte for each of the `width` times `height` pixels. Each byte must be an index into
 * `palette`.
 *
 * `encodeIndexed` fails with a `PngError` for one of these:
 *
 * - a `width` or `height` that is not an integer from 1 to 2147483647
 * - `pixels` with the wrong length
 * - a palette that is empty or has more than 256 colors
 * - a color that is not four integers from 0 to 255
 * - an index outside the palette
 * - a runtime that cannot compress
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
  // PNG treats colors after the end of tRNS as opaque, so stop at the last non-opaque color.
  const alphas = palette
    .slice(0, palette.findLastIndex((color) => color[3] < 255) + 1)
    .map((color) => color[3]);
  if (alphas.length > 0) colors.push(chunk("tRNS", new Uint8Array(alphas)));
  return file(width, height, depth, INDEXED, colors, rows);
}
