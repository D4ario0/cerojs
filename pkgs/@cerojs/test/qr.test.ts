import { createHash } from "node:crypto";
import { describe, expect, expectTypeOf, it, vi } from "vite-plus/test";
import type { AsyncResult, Result } from "cerojs";
import {
  Qr,
  png,
  svg,
  terminal,
  type Drawing,
  type InvalidDrawing,
  type Matrix,
  type Recovery,
  type Renderer,
  type SvgOptions,
} from "cerojs/qr";
import { expectError, expectOk } from "cerojs/testing";
import { encodeSegments } from "../src/qr/encoder/segments.ts";
import { blocks, pixels } from "./support/pixels.ts";

const rows = (matrix: Matrix) => matrix.map((row) => row.map(Number).join(""));
const dot: Drawing = { modules: [[true]], finders: [] };
const qr = expectOk(Qr.encode("HELLO"));

describe("Qr", () => {
  // Recorded after the encoder matched the 9,281 codes of python-qrcode in paulmillr/qr-code-vectors.
  it.each<[string, Recovery, string]>([
    ["https://example.com", "M", "96751a2f30b892ed"],
    ["0123456789", "L", "154fc0e6cdaf4c53"],
    ["HELLO WORLD", "Q", "453d0cc77a27d60d"],
    ["Grüße, 你好 👋", "H", "7675714d1601a1df"],
    ["x".repeat(1000), "M", "e9dd5f05743a886f"],
    ["7".repeat(7089), "L", "b578f549d44ab7f7"],
    ["", "M", "553a4c896e4efbe0"],
  ])("draws the same modules as python-qrcode: %.20s", (text, recovery, hash) => {
    const code = expectOk(Qr.encode(text, { recovery }));
    expect(code).toMatchObject({ text, recovery });
    expect(
      createHash("sha256").update(rows(code.modules).join("\n")).digest("hex").slice(0, 16),
    ).toBe(hash);
  });

  it.each([
    ["L", 2953, 4296, 7089],
    ["M", 2331, 3391, 5596],
    ["Q", 1663, 2420, 3993],
    ["H", 1273, 1852, 3057],
  ] as const)(
    "with %s holds %i bytes, %i capitals or %i digits, and no more",
    (recovery, bytes, capitals, digits) => {
      for (const [letter, limit] of [
        ["x", bytes],
        ["A", capitals],
        ["7", digits],
      ] as const) {
        expect(expectOk(Qr.encode(letter.repeat(limit), { recovery })).modules).toHaveLength(177);
        expectError(Qr.encode(letter.repeat(limit + 1), { recovery }), "QrTooLong");
      }
    },
  );

  it("does not share its modules with the next one", () => {
    const before = rows(qr.modules);
    expectOk(Qr.encode("WORLD"));
    expect(rows(qr.modules)).toEqual(before);
  });

  it("fails for another recovery", () => {
    for (const recovery of ["X", "m", "", "toString"]) {
      expect(
        expectError(Qr.encode("a", { recovery: recovery as "L" }), "InvalidRecovery"),
      ).toMatchObject({ recovery });
    }
  });

  it("gives no codewords for a version that is too small, by its length or its bits", () => {
    expect(encodeSegments(1, "low", "byte", "x".repeat(17))).toBeInstanceOf(Uint8Array);
    expect(encodeSegments(1, "low", "byte", "x".repeat(18))).toBeUndefined();
    expect(encodeSegments(1, "low", "byte", "x".repeat(256))).toBeUndefined();
  });
});

describe("Renderer", () => {
  it("can be your own, and gives what it gives", () => {
    expectTypeOf(qr.render(svg())).toEqualTypeOf<Result<string, InvalidDrawing>>();
    expectTypeOf(qr.render(png())).toEqualTypeOf<
      AsyncResult<Uint8Array<ArrayBuffer>, InvalidDrawing>
    >();
    const own: Renderer<Drawing["finders"]> = { render: ({ finders }) => finders };
    expect(qr.render(own)).toEqual([
      { corner: "topLeft", x: 0, y: 0 },
      { corner: "topRight", x: 14, y: 0 },
      { corner: "bottomLeft", x: 0, y: 14 },
    ]);
  });

  it("does not take the options of barcodes", () => {
    // @ts-expect-error a QR code has no bars
    svg({ barHeight: 40 });
    // @ts-expect-error nor text under it
    png({ showText: false });
  });
});

describe("svg", () => {
  const draw = (options?: SvgOptions) => expectOk(qr.render(svg(options)));

  it("draws the margin, the size and the background", () => {
    expect(draw({ scale: 2 })).toMatch(
      /^<svg xmlns="http:\/\/www.w3.org\/2000\/svg" viewBox="0 0 29 29" width="58" height="58" shape-rendering="crispEdges"><rect width="29" height="29" fill="#fff"\/><path d="M4 4h7v1h-7z/,
    );
    expect(draw()).toContain('width="116"');
    expect(draw({ size: 200 })).toContain('width="200" height="200"');
    expect(draw({ margin: 0, background: "transparent" })).toMatch(
      /viewBox="0 0 21 21"[^>]*><path d="M0 0h7v1h-7z/,
    );
  });

  it("escapes what it is given", () => {
    const bad = '"><script>&\u0000\ud800';
    const text = draw({ title: bad, color: bad, background: bad, corners: { color: bad } });
    expect(text).not.toContain("<script>");
    expect(text).toContain("<title>&quot;&gt;&lt;script&gt;&amp; \ufffd</title>");
  });

  it("styles the dots and each corner", () => {
    const text = draw({
      dots: "round",
      corners: { shape: "round", color: "#00f", topRight: { color: "#f00" } },
    });
    expect(
      [...text.matchAll(/d="M[\d. ]+(.)[^"]*" fill="(#\w+)" fill-rule/g)].map((match) =>
        match.slice(1),
      ),
    ).toEqual([
      ["a", "#00f"],
      ["a", "#f00"],
      ["a", "#00f"],
    ]);
    expect(text).not.toContain("crispEdges");
  });

  it("fails for what it cannot draw", () => {
    for (const options of [
      { scale: 0 },
      { size: NaN },
      { size: 10, scale: 1 },
      { margin: -1 },
      { margin: 0.5 },
      { dots: "star" },
      { corners: { topLeft: { shape: "star" } } },
    ])
      expectError(qr.render(svg(options as SvgOptions)), "InvalidDrawing");
    for (const modules of [[], [[true], [true, false]]])
      expectError(svg().render({ ...dot, modules }), "InvalidDrawing");
  });
});

describe("png", () => {
  it("draws each module, with its margin", async () => {
    const image = pixels(expectOk(await qr.render(png({ scale: 3 }))));
    expect([image.width, image.height]).toEqual([87, 87]);
    for (let y = 0; y < 87; y++)
      for (let x = 0; x < 87; x++) {
        expect(image.dark(x, y)).toBe(
          qr.modules[Math.floor(y / 3) - 4]?.[Math.floor(x / 3) - 4] ?? false,
        );
      }
  });

  it("fails in a runtime that cannot compress", async () => {
    vi.stubGlobal("CompressionStream", undefined);
    try {
      expect(expectError(await qr.render(png()), "InvalidDrawing").message).toContain(
        "CompressionStream",
      );
    } finally {
      vi.unstubAllGlobals();
    }
  });

  it("takes colors with and without transparency", async () => {
    expect(
      pixels(expectOk(await png({ color: "#1a3", background: "transparent" }).render(dot))),
    ).toMatchObject({ palette: [17, 170, 51, 17, 170, 51], alpha: [0] });
    expect(
      pixels(expectOk(await png({ color: "#00000080", background: "#abcf" }).render(dot))),
    ).toMatchObject({ palette: [170, 187, 204, 0, 0, 0], alpha: [255, 128] });
  });

  it("fails for what it cannot draw", async () => {
    for (const options of [
      { scale: 2.5 },
      { scale: 0 },
      { scale: 1e6 },
      { color: "red" },
      { color: "#12345" },
      { background: "rgb(0 0 0)" },
      { margin: -1 },
    ]) {
      expectError(await png(options).render(dot), "InvalidDrawing");
    }
  });
});

it("terminal draws the light modules, or the dark ones", () => {
  const drawn = blocks(expectOk(qr.render(terminal({ margin: 1 }))));
  expect(drawn.slice(1, 22).map((row) => row.slice(1, 22).map((on) => !on))).toEqual(qr.modules);
  expect(blocks(expectOk(qr.render(terminal({ margin: 0, invert: true })))).slice(0, 21)).toEqual(
    qr.modules,
  );
  for (const margin of [-1, 1e10]) expectError(qr.render(terminal({ margin })), "InvalidDrawing");
});
