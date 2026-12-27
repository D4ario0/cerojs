import { readFileSync } from "node:fs";
import { describe, expect, expectTypeOf, it } from "vite-plus/test";
import type { AsyncResult, Result } from "cerojs";
import {
  Code128,
  Ean13,
  Ean8,
  UpcA,
  png,
  svg,
  terminal,
  type Drawing,
  type InvalidBarcode,
  type InvalidDrawing,
  type SvgOptions,
  type WrongCheckDigit,
} from "cerojs/barcode";
import { expectError, expectOk } from "cerojs/testing";
import { blocks, pixels } from "./support/pixels.ts";

const ean = expectOk(Ean13.encode("400638133393"));

describe("barcodes", () => {
  const recorded = JSON.parse(
    readFileSync(new URL("./fixtures/linear-codes.json", import.meta.url), "utf8"),
  ) as Record<
    "ean_13" | "ean_8" | "upc_a" | "code_128",
    { value: string; text?: string; widths: string }[]
  >;
  const widths = (modules: readonly boolean[]) =>
    modules
      .map(Number)
      .join("")
      .match(/0+|1+/g)!
      .map((run) => run.length)
      .join("");

  it.each([
    ["ean_13", Ean13],
    ["ean_8", Ean8],
    ["upc_a", UpcA],
    ["code_128", Code128],
  ] as const)("%s matches the recorded ones", (format, type) => {
    for (const { value, text = value, widths: expected } of recorded[format]) {
      const code = type.encode(value).getOrThrow();
      expect(code.text).toBe(text);
      expect(widths(code.modules)).toBe(expected);
      expect(type.encode(text).getOrThrow().modules).toEqual(code.modules);
    }
  });

  it("says which check digit was expected", () => {
    expectTypeOf(Ean13.encode("")).toEqualTypeOf<Result<Ean13, InvalidBarcode | WrongCheckDigit>>();
    expect(expectError(Ean13.encode("4006381333932"), "WrongCheckDigit").expected).toBe("1");
    expect(expectError(Ean8.encode("96385075"), "WrongCheckDigit").expected).toBe("4");
    expect(expectError(UpcA.encode("036000291453"), "WrongCheckDigit").expected).toBe("2");
  });

  it("refuses letters, other lengths and other digits", () => {
    for (const value of [
      "",
      "12",
      "40063813339a",
      "40063813339311",
      " 400638133393",
      "400638133393\n",
      "٤٠٠٦٣٨١٣٣٣٩٣",
    ]) {
      for (const type of [Ean13, Ean8, UpcA]) expectError(type.encode(value), "InvalidBarcode");
    }
  });

  it("Code128 takes all of ASCII, in as few symbols as it can", () => {
    const length = (text: string) => expectOk(Code128.encode(text)).modules.length;
    // The start, the check digit and the stop take 35. Each other symbol takes 11.
    expect(
      ["a", "123456", "12345", "a1234b", "a\u0001b", "ab\u0001\u0002\u0003"].map(length),
    ).toEqual([46, 68, 79, 101, 79, 101]);
    expectOk(Code128.encode(String.fromCharCode(...Array(128).keys())));
    for (const text of ["", "é", "a\u0080", "👋"])
      expectError(Code128.encode(text), "InvalidBarcode");
  });
});

describe("renderers", () => {
  const draw = (options?: SvgOptions) => expectOk(ean.render(svg(options)));

  it("get plain data, and give what they give", () => {
    expect(
      expectOk(Ean8.encode("9638507")).render({ render: (drawing: Drawing) => drawing }),
    ).toMatchObject({
      guards: [
        [0, 3],
        [31, 36],
        [64, 67],
      ],
      text: [
        { text: "9638", center: 17 },
        { text: "5074", center: 50 },
      ],
    });
    expectTypeOf(ean.render(svg())).toEqualTypeOf<Result<string, InvalidDrawing>>();
    expectTypeOf(ean.render(png())).toEqualTypeOf<
      AsyncResult<Uint8Array<ArrayBuffer>, InvalidDrawing>
    >();
    // @ts-expect-error a barcode has no dots
    svg({ dots: "round" });
  });

  it("svg puts the digits of an EAN between its long bars", () => {
    const text = draw({ barHeight: 40, scale: 1 });
    expect(text).toContain('viewBox="0 0 117 71"'); // 11 + 40 of the bars + 2 + 7 of the text + 11
    expect(text).toMatch(/<path d="M11 11h1v45h-1zM13 11h1v45h-1zM17 11h2v40h-2z/);
    expect(
      [...text.matchAll(/<text x="([\d.]+)"[^>]*>([^<]*)/g)].map((match) => match.slice(1)),
    ).toEqual([
      ["5", "4"],
      ["35", "006381"],
      ["82", "333931"],
    ]);
    expect(draw({ showText: false })).not.toContain("<text");
  });

  it("svg escapes the text, and makes room for a wide one", () => {
    const code = expectOk(Code128.encode("a<b\tc"));
    expect(expectOk(code.render(svg({ fontFamily: '"><script>' })))).toMatch(
      /&quot;&gt;&lt;script[^<]*>a&lt;b c<\/text>/,
    );
    const wide = expectOk(
      svg({ margin: 0 }).render({
        modules: [true],
        guards: [],
        text: [{ text: "123456", center: 0.5 }],
      }),
    );
    expect(wide).toContain('viewBox="0 0 35 59"');
  });

  it("png draws the same, with its own font", async () => {
    const image = pixels(expectOk(await ean.render(png({ barHeight: 40 }))));
    expect([image.width, image.height]).toEqual([234, 142]);
    expect([image.dark(22, 108), image.dark(34, 108)]).toEqual([true, false]);
    const four = Array.from({ length: 7 }, (_, y) =>
      Array.from({ length: 5 }, (_, x) =>
        image.dark((2.5 + x) * 2, (53 + y) * 2) ? "#" : ".",
      ).join(""),
    );
    expect(four).toEqual(["...#.", "..##.", ".#.#.", "#..#.", "#####", "...#.", "...#."]);
  });

  it("terminal draws bars", () => {
    const drawn = blocks(expectOk(ean.render(terminal({ barHeight: 4, margin: 0, invert: true }))));
    expect(drawn).toEqual(Array(4).fill(ean.modules));
  });

  it("fail for what they cannot draw", async () => {
    for (const options of [{ barHeight: 0 }, { barHeight: 1.5 }, { margin: -1 }]) {
      expectError(ean.render(svg(options)), "InvalidDrawing");
      expectError(ean.render(terminal(options)), "InvalidDrawing");
      expectError(await ean.render(png(options)), "InvalidDrawing");
    }
    expectError(svg().render({ modules: [], guards: [], text: [] }), "InvalidDrawing");
    for (const options of [{ size: Number("abc") }, { scale: 0 }, { size: 10, scale: 1 }])
      expectError(ean.render(svg(options)), "InvalidDrawing");
    expectError(await ean.render(png({ color: "navy" })), "InvalidDrawing");
  });

  it("fail for a text that makes the image too large, and draw it with a smaller scale", async () => {
    const code = expectOk(Code128.encode("a".repeat(200)));
    expect(expectError(await code.render(png({ scale: 8 })), "InvalidDrawing").message).toContain(
      "18056x648",
    );
    expectOk(await code.render(png({ scale: 2 })));
    expectError(ean.render(terminal({ barHeight: 1e10 })), "InvalidDrawing");
  });
});
