import { readdirSync, readFileSync } from "node:fs";
import { Miniflare, convertV4MiniflareOptions } from "miniflare";
import { describe, expect, expectTypeOf, it, vi } from "vite-plus/test";
import type { Result } from "cerojs";
import {
  Code128,
  code128Reader,
  Ean13,
  ean13Reader,
  Ean8,
  ean8Reader,
  UpcA,
  upcAReader,
} from "cerojs/barcode";
import {
  Qr,
  qrReader,
  type CodeNotFound,
  type Image,
  type ImageTooLarge,
  type InvalidImage,
  type Matrix,
  type QrReadOptions,
} from "cerojs/qr";
import { expectError, expectOk } from "cerojs/testing";
import { rsCached, rsEcc } from "../src/qr/encoder/reed-solomon.ts";
import { drawSymbol, matGet } from "../src/qr/encoder/bitmap.ts";
import { capacity } from "../src/qr/encoder/tables.ts";
import { bundle } from "./support/bundle.ts";
import { photograph, random, type Distortion } from "./support/distort.ts";
import { readPng } from "./support/read-png.ts";

// Reading images is all CPU: seconds when idle, and several times that on a busy machine.
vi.setConfig({ testTimeout: 60_000 });

const wasm = (path: string) => readFileSync(new URL(import.meta.resolve(`cerojs/${path}.wasm`)));
const qr = await expectOk(qrReader());
const readers = {
  ean13: await expectOk(ean13Reader()),
  ean8: await expectOk(ean8Reader()),
  upcA: await expectOk(upcAReader()),
  code128: await expectOk(code128Reader()),
};
type Kind = keyof typeof readers;
const kinds = Object.keys(readers) as Kind[];

const gray = (width: number, height: number, value: (i: number) => number): Image => {
  const data = new Uint8ClampedArray(width * height * 4);
  for (let i = 0; i < width * height; i++) data.fill(value(i), 4 * i, 4 * i + 4);
  return { width, height, data };
};
const draw = (modules: Matrix, scale = 4, margin = 4) => {
  const side = (modules.length + 2 * margin) * scale;
  const at = (i: number) => Math.floor(i / scale) - margin;
  return gray(side, side, (i) => (modules[at(Math.floor(i / side))]?.[at(i % side)] ? 0 : 255));
};
const text = (result: Result<string, unknown>) => (result.ok ? result.value : undefined);
const good = draw(expectOk(Qr.encode("still works")).modules);

describe("barcodes", () => {
  const next = random(2024);
  const pick = (n: number) => Math.floor(next() * n);
  const digits = (n: number) => Array.from({ length: n }, () => pick(10)).join("");
  const letters = (n: number) =>
    Array.from({ length: n }, () => String.fromCharCode(32 + pick(95))).join("");
  const samples = () =>
    (
      [
        ["ean13", Ean13.encode(digits(12))],
        ["ean8", Ean8.encode(digits(7))],
        ["upcA", UpcA.encode(digits(11))],
        ["code128", Code128.encode(letters(3 + pick(10)))],
        ["code128", Code128.encode(digits(8))],
      ] as const
    ).map(([kind, code]) => ({ kind, ...code.getOrThrow() }));
  /** What a reader may say. A UPC-A is an EAN-13 that starts with 0. */
  const allowed = (reader: Kind, code: { kind: Kind; text: string }) =>
    reader === code.kind
      ? code.text
      : reader === "ean13" && code.kind === "upcA"
        ? `0${code.text}`
        : reader === "upcA" && code.kind === "ean13" && code.text.startsWith("0")
          ? code.text.slice(1)
          : undefined;

  it.each<[string, Distortion]>([
    ["2 pixels for each module", { scale: 2 }],
    ["a fractional scale", { scale: 2.7 }],
    ["upside down", { scale: 3, angle: 180 }],
    ["tilted, upside down", { scale: 3, angle: 190 }],
    ["blurred", { scale: 4, blur: 2 }],
    ["noisy", { scale: 3, noise: 25 }],
    ["a shadow on one side", { scale: 3, shade: 0.3 }],
    ["faint", { scale: 3, dark: 100, light: 150, noise: 4 }],
    ["thick bars", { scale: 3, spread: 0.3 }],
    ["thin bars", { scale: 3, spread: -0.3 }],
    ["short bars", { scale: 3, height: 4 }],
    [
      "a bit of everything",
      { scale: 3, blur: 0.8, angle: 4, noise: 8, shade: 0.5, dark: 40, light: 200, spread: 0.15 },
    ],
  ])("are read by their reader and no other: %s", (_, distortion) => {
    for (let seed = 1; seed <= 3; seed++)
      for (const code of samples()) {
        const image = photograph(code.modules, { ...distortion, seed });
        for (const kind of kinds)
          expect(text(readers[kind].read(image)), `${kind} on ${code.kind} ${code.text}`).toBe(
            allowed(kind, code),
          );
      }
  });

  it("are never read wrong, however bad the image", () => {
    let found = 0;
    for (let seed = 1; seed <= 40; seed++)
      for (const code of samples()) {
        const image = photograph(code.modules, {
          scale: 1 + 2 * next(),
          blur: 2 * next(),
          noise: 30 * next(),
          angle: 8 * next(),
          shade: 0.2 + 0.8 * next(),
          height: 12,
          seed,
        });
        for (const kind of kinds) {
          const result = readers[kind].read(image);
          if (!result.ok) continue;
          expect(result.value).toBe(allowed(kind, code));
          found++;
        }
      }
    expect(found).toBeGreaterThan(30); // or this proves nothing
  });

  it("are not found in bars at random, nor with a wrong check digit", () => {
    for (let seed = 1; seed <= 100; seed++) {
      const runs = Array.from({ length: [43, 59, 49, 55][seed % 4]! }, () => 1 + pick(4));
      const image = photograph(
        runs.flatMap((n, i) => Array<boolean>(n).fill(i % 2 === 0)),
        { scale: 2, height: 8, seed },
      );
      for (const kind of kinds) expectError(readers[kind].read(image), "CodeNotFound");
    }
    // The 3 and the 9 of the right half swapped: valid bars, and the same digits.
    const row = expectOk(Ean13.encode("400638133393")).modules;
    const swapped = [
      ...row.slice(0, 64),
      ...row.slice(71, 78),
      ...row.slice(64, 71),
      ...row.slice(78),
    ];
    expectError(readers.ean13.read(photograph(swapped, { scale: 3 })), "CodeNotFound");
  });

  it("of Code 128 have all of ASCII", () => {
    for (let from = 0; from < 128; from += 16) {
      const all = String.fromCharCode(...Array.from({ length: 16 }, (_, i) => from + i));
      expect(
        expectOk(
          readers.code128.read(photograph(expectOk(Code128.encode(all)).modules, { scale: 2 })),
        ),
      ).toBe(all);
    }
  });
});

describe("QR codes", () => {
  const folder = new URL("./fixtures/qr-decoding/", import.meta.url);
  const files = readdirSync(folder).filter((file) => file.endsWith(".png"));
  it("reads the 26 symbols of BoofCV", () => {
    expect(files).toHaveLength(26);
    for (const file of files) {
      const { width, height, rgba } = readPng(new Uint8Array(readFileSync(new URL(file, folder))));
      const expected = readFileSync(new URL(file.replace(".png", ".txt"), folder), "utf8");
      // The symbols have CRLF and end with one. The files have LF, and no last one.
      const read = expectOk(qr.read({ width, height, data: new Uint8Array(rgba) }));
      expect(read.replaceAll("\r\n", "\n").replace(/\n$/, ""), file).toBe(
        expected.replace(/\n$/, ""),
      );
    }
  });

  it("reads what Qr writes, light on dark too", () => {
    for (const value of ["https://example.com", "Grüße, 你好 👋", "7".repeat(5596), ""]) {
      const { modules } = expectOk(Qr.encode(value));
      expect(expectOk(qr.read(draw(modules, 3)))).toBe(value);
    }
    expect(expectOk(qr.read({ ...good, data: good.data.map((value) => 255 - value) }))).toBe(
      "still works",
    );
  });

  /** A version 5-L code, which has one block, with these fields of bits as its data. */
  const code = (fields: readonly (readonly [value: number, bits: number])[]) => {
    const { words, blockLen } = capacity(5, "low");
    const bits = fields
      .map(([value, count]) => value.toString(2).padStart(count, "0"))
      .join("")
      .padEnd(blockLen * 8, "0");
    const data = Uint8Array.from({ length: blockLen }, (_, i) =>
      parseInt(bits.slice(8 * i, 8 * i + 8), 2),
    );
    const { gen, mul32 } = rsCached(words);
    const symbol = drawSymbol(5, "low", Uint8Array.of(...data, ...rsEcc(data, gen, mul32)));
    const side = Array.from({ length: symbol.size }, (_, i) => i);
    return draw(side.map((y) => side.map((x) => matGet(symbol, x, y) === 1)));
  };
  const eci = (id: number) =>
    [
      [7, 4],
      [id, 8],
    ] as const;
  const bytes = (...values: number[]) =>
    [[4, 4], [values.length, 8], ...values.map((value) => [value, 8] as const)] as const;

  it.each([
    ["UTF-8 without saying so", bytes(0xc3, 0xa9), "é"],
    ["Latin-1", [...eci(3), ...bytes(0xe9)], "é"],
    ["Shift JIS", [...eci(20), ...bytes(0x93, 0xfa, 0x96, 0x7b)], "日本"],
    ["an ECI of two bytes", [[7, 4], [0x8000 | 28, 16], ...bytes(0xa4, 0xe9)], "日"],
    [
      "a new ECI between segments",
      [...eci(3), ...bytes(0xe9), ...eci(26), ...bytes(0xc3, 0xa9)],
      "éé",
    ],
    ["a character cut in two", [...bytes(0xc3), ...bytes(0xa9)], "\ufffd\ufffd"],
    ["an unknown ECI", [...eci(12), ...bytes(0x41)], undefined],
    ["ibm437, which no runtime has", [...eci(2), ...bytes(0x41)], undefined],
    [
      "kanji mode",
      [
        [8, 4],
        [1, 8],
        [0, 13],
      ],
      undefined,
    ],
    [
      "three digits over 999",
      [
        [1, 4],
        [3, 10],
        [1000, 10],
      ],
      undefined,
    ],
    [
      "a length past the end",
      [
        [4, 4],
        [255, 8],
      ],
      undefined,
    ],
  ] as const)("text in %s", (_, fields, expected) => {
    expect(text(qr.read(code(fields), { effort: Infinity }))).toBe(expected);
    expect(text(qr.read(good))).toBe("still works");
  });

  it("tries as often as `effort` says, and for as long as `timeoutMs`", () => {
    // Three finder patterns more, which mislead the first tries.
    const hard = draw(expectOk(Qr.encode("needs a retry")).modules, 6, 30);
    for (const [left, top] of [
      [20, 20],
      [110, 20],
      [20, 110],
    ] as const) {
      for (let y = 0; y < 42; y++)
        for (let x = 0; x < 42; x++) {
          const ring = Math.max(Math.abs(Math.floor(x / 6) - 3), Math.abs(Math.floor(y / 6) - 3));
          const at = 4 * ((top + y) * hard.width + left + x);
          if (ring !== 2) hard.data.fill(0, at, at + 3);
        }
    }
    const read = (options?: QrReadOptions) => text(qr.read(hard, options));
    expect([
      read(),
      read({ effort: 1 }),
      read({ effort: Infinity, timeoutMs: 0 }),
      read({ effort: Infinity }),
    ]).toEqual([undefined, undefined, undefined, "needs a retry"]);
    for (const options of [{ effort: 0 }, { effort: NaN }, { timeoutMs: -1 }])
      expectError(qr.read(hard, options), "InvalidImage");
  });
});

describe("images", () => {
  const next = random(1);
  const all = [qr, ...Object.values(readers)];

  it("without a code are a miss, and the next one is read", () => {
    const noise = (width: number, height: number, levels = 256) =>
      gray(width, height, () => Math.floor(next() * levels) * (255 / (levels - 1)));
    const images = [
      gray(640, 480, () => 0),
      gray(640, 480, () => 255),
      noise(640, 480),
      noise(641, 479, 2),
      noise(4096, 1),
      noise(1, 4096),
      // More finder patterns than the QR reader has room for.
      gray(97, 96, (i) =>
        Number("01000101"[(i % 97) % 8]) ^ Number("0100010111"[Math.floor(i / 97) % 10]) ? 255 : 0,
      ),
    ];
    for (let width = 1; width <= 24; width++)
      for (let height = 1; height <= 24; height++) images.push(noise(width, height, 2));
    for (const image of images) {
      expectError(qr.read(image, { effort: 200 }), "CodeNotFound");
      for (const kind of kinds) expectError(readers[kind].read(image), "CodeNotFound");
    }
    expect(expectOk(qr.read(good))).toBe("still works");
  });

  it("can have no alpha", () => {
    const data = good.data.filter((_, i) => i % 4 !== 3);
    expect(expectOk(qr.read({ ...good, data }))).toBe("still works");
  });

  it("can have up to 4,096 pixels each side", () => {
    expectTypeOf(qr.read).returns.toEqualTypeOf<
      Result<string, CodeNotFound | ImageTooLarge | InvalidImage>
    >();
    expectTypeOf<ImageData>().toExtend<Image>();
    const large = gray(4096, 4096, () => 255);
    expectOk(Ean13.encode("400638133393")).modules.forEach((dark, x) => {
      if (dark)
        for (let y = 2000; y < 2200; y++)
          large.data.fill(0, (y * 4096 + 500 + 8 * x) * 4, (y * 4096 + 508 + 8 * x) * 4);
    });
    expect(expectOk(readers.ean13.read(large))).toBe("4006381333931");
    for (const reader of all)
      expectError(
        reader.read({ width: 4097, height: 1, data: new Uint8Array(4097 * 4) }),
        "ImageTooLarge",
      );
  });

  it("fail when the data is of another size", () => {
    for (const [width, height, length] of [
      [64, 64, 64 * 64 * 4 - 1],
      [0, 0, 0],
      [-8, -8, 256],
      [1.5, 2, 12],
      [NaN, 1, 4],
      [10, 10, 100],
    ] as const) {
      for (const reader of all)
        expectError(reader.read({ width, height, data: new Uint8Array(length) }), "InvalidImage");
    }
  });
});

describe("loading", () => {
  it("takes a compiled module, without imports, and compiles its own", async () => {
    for (const [name, load] of [
      ["qr/reader", qrReader],
      ["barcode/ean", ean13Reader],
      ["barcode/code128", code128Reader],
    ] as const) {
      const module = await WebAssembly.compile(wasm(name));
      expect(WebAssembly.Module.imports(module)).toEqual([]);
      await expectOk(load({ module }));
    }
    await expectError(qrReader({ module: {} as WebAssembly.Module }), "ReaderUnavailable");
    await expectOk(qrReader());
  });

  it("works in workerd with the module, and says so without it", async () => {
    const script = `
      import { Qr, qrReader } from "cerojs/qr";
      import module from "cerojs/qr/reader.wasm";
      const tag = (error: { _tag: string }) => error._tag;
      export default { async fetch() {
        const { modules } = Qr.encode("from workerd").getOrThrow();
        const side = (modules.length + 8) * 3;
        const data = new Uint8Array(side * side * 4).fill(255);
        for (let y = 0; y < side; y++) for (let x = 0; x < side; x++) {
          if (modules[Math.floor(y / 3) - 4]?.[Math.floor(x / 3) - 4]) data.fill(0, (y * side + x) * 4, (y * side + x) * 4 + 3);
        }
        const read = async (options?: any) => (await qrReader(options)).match({ Ok: reader => reader.read({ width: side, height: side, data }).match({ Ok: text => text, Unknown: tag }), ReaderUnavailable: tag });
        return Response.json([await read({ module }), await read()]);
      } };`;
    const mf = new Miniflare(
      convertV4MiniflareOptions({
        modules: [
          {
            type: "ESModule",
            path: "index.js",
            contents: new TextDecoder().decode(await bundle(script)),
          },
          { type: "CompiledWasm", path: "cerojs/qr/reader.wasm", contents: wasm("qr/reader") },
        ],
        compatibilityDate: "2026-12-01",
      }),
    );
    try {
      // Twice: what the first request loaded is used by the second.
      for (let i = 0; i < 2; i++)
        expect(await (await mf.dispatchFetch("http://worker/")).json()).toEqual([
          "from workerd",
          "ReaderUnavailable",
        ]);
    } finally {
      await mf.dispose();
    }
  });
});
