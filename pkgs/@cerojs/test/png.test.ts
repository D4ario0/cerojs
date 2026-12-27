import { describe, expect, expectTypeOf, it } from "vite-plus/test";
import type { AsyncResult } from "cerojs";
import { expectError, expectOk } from "cerojs/testing";
import { Png } from "cerojs/encoding";
import { readPng } from "./support/read-png.ts";

const nearest = (a: number, b: number, c: number) =>
  [a, b, c].reduce((best, one) =>
    Math.abs(a + b - c - one) < Math.abs(a + b - c - best) ? one : best,
  );
const refused = (result: AsyncResult<unknown, Png.PngError>) => expectError(result, "PngError");

it("returns the bytes, not a Result", () => {
  expectTypeOf(Png.encode).returns.toEqualTypeOf<
    AsyncResult<Uint8Array<ArrayBuffer>, Png.PngError>
  >();
  expectTypeOf<ImageData>().toExtend<Png.Image>();
});

describe("encode", () => {
  it("keeps every pixel, with each of the five filters", async () => {
    const [width, height] = [37, 60];
    let seed = 1;
    const noise = () => (seed = (seed * 48271) % 2147483647) & 0xff;
    const data = new Uint8ClampedArray(width * height * 4);
    for (let y = 0; y < height; y++)
      for (let i = 0; i < width * 4; i++) {
        const at = y * width * 4 + i;
        const [a, b, c] = [
          i >= 4 ? data[at - 4]! : 0,
          data[at - width * 4] ?? 0,
          i >= 4 ? (data[at - width * 4 - 4] ?? 0) : 0,
        ];
        // Rows made so that a different filter fits each one.
        data[at] = [noise() & 3, a + 1, b + 1, ((a + b) >> 1) + 1, noise(), nearest(a, b, c) + 1][
          y % 6
        ]!;
      }
    const image = readPng(await expectOk(Png.encode({ width, height, data })));
    expect(image).toMatchObject({
      width,
      height,
      depth: 8,
      color: 6,
      chunks: ["IHDR", "IDAT", "IEND"],
    });
    expect(image.rgba).toEqual([...data]);
    expect([...image.filters].sort()).toEqual([0, 1, 2, 3, 4]);
  });

  it("takes a view and an image of one pixel", async () => {
    expect(
      readPng(
        await expectOk(
          Png.encode({
            width: 1,
            height: 1,
            data: new Uint8Array([9, 1, 2, 3, 4, 9]).subarray(1, 5),
          }),
        ),
      ).rgba,
    ).toEqual([1, 2, 3, 4]);
  });

  it("panics when the size is wrong", async () => {
    for (const [width, height, length] of [
      [0, 1, 0],
      [1.5, 2, 12],
      [-1, -1, 4],
      [NaN, 1, 0],
      [2, 2, 15],
      [2 ** 31, 1, 4],
    ] as const) {
      await refused(Png.encode({ width, height, data: new Uint8Array(length) }));
    }
  });
});

describe("encodeIndexed", () => {
  it("uses as few bits as the colors need, for widths that do not fill a byte", async () => {
    for (const [count, depth] of [
      [1, 1],
      [2, 1],
      [3, 2],
      [4, 2],
      [5, 4],
      [16, 4],
      [17, 8],
      [256, 8],
    ] as const) {
      const palette = Array.from({ length: count }, (_, i) => [i, 255 - i, 7, 255] as const);
      for (const width of [1, 7, 8, 9]) {
        const pixels = new Uint8Array(width * 40).map((_, i) => (i * 7) % count);
        const image = readPng(
          await expectOk(Png.encodeIndexed({ width, height: 40, palette, pixels })),
        );
        expect(image).toMatchObject({
          width,
          height: 40,
          depth,
          color: 3,
          chunks: ["IHDR", "PLTE", "IDAT", "IEND"],
        });
        expect(image.rgba).toEqual([...pixels].flatMap((index) => palette[index]!));
      }
    }
  });

  it("writes transparency up to the last color that has it", async () => {
    const palette = [
      [1, 1, 1, 255],
      [2, 2, 2, 0],
      [3, 3, 3, 255],
    ] as const;
    const bytes = await expectOk(
      Png.encodeIndexed({
        width: 3,
        height: 1,
        palette,
        pixels: new Uint8Array([0, 1, 2]),
      }),
    );
    expect(readPng(bytes)).toMatchObject({
      chunks: ["IHDR", "PLTE", "tRNS", "IDAT", "IEND"],
      rgba: palette.flat(),
    });
  });

  it("panics for what does not fit together", async () => {
    const black = [0, 0, 0, 255] as const;
    const image = { width: 2, height: 1, palette: [black], pixels: new Uint8Array(2) };
    await expectOk(Png.encodeIndexed(image));
    for (const wrong of [
      { palette: [] },
      { palette: Array(257).fill(black) },
      { palette: [[0, 0, 0, 256]] },
      { palette: [[0, 0, 0.5, 1]] },
      { palette: [[0, 0, 0]] },
      { pixels: new Uint8Array(1) },
      { pixels: new Uint8Array([0, 1]) },
      { height: 0 },
    ])
      await refused(Png.encodeIndexed({ ...image, ...wrong } as Png.IndexedImage));
  });
});
