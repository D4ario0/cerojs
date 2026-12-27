import { describe, expect, expectTypeOf, it } from "vite-plus/test";
import * as z from "zod";
import { Result, type Schema } from "cerojs";
import {
  Base64,
  Hex,
  Json,
  Utf8,
  type NotWritable,
  Compression,
  Csv,
  Toml,
  Xml,
  Yaml,
} from "cerojs/encoding";
import { expectError, expectOk } from "cerojs/testing";

const bytes = (...values: number[]) => Uint8Array.from(values);

describe("Json", () => {
  const Config = z.object({ port: z.number() });

  it("parses text to unknown", () => {
    expectTypeOf(Json.parse("1")).toEqualTypeOf<Result<unknown, Json.JsonError>>();
    expect(expectOk(Json.parse('{"a":[1,null]}'))).toEqual({ a: [1, null] });
    expect(expectError(Json.parse("{"), "JsonError").cause).toBeInstanceOf(SyntaxError);
  });

  it("decodes, telling malformed text from the wrong shape", () => {
    const result = Json.decode(Config, '{"port":8080}');
    expectTypeOf(result).toEqualTypeOf<
      Result<{ port: number }, Json.JsonError | Schema.SchemaError>
    >();
    expect(expectOk(result)).toEqual({ port: 8080 });
    expectError(Json.decode(Config, "{"), "JsonError");
    expect(expectError(Json.decode(Config, '{"port":"x"}'), "SchemaError").issues[0]!.path).toEqual(
      ["port"],
    );
  });

  it("writes text, and panics on a value with no JSON form", () => {
    expectTypeOf(Json.stringify({})).toEqualTypeOf<Result<string, NotWritable>>();
    expect(expectOk(Json.stringify({ a: [1, undefined] }))).toBe('{"a":[1,null]}');
    expect(expectOk(Json.stringify(null))).toBe("null");
    const cycle: { self?: unknown } = {};
    cycle.self = cycle;
    for (const value of [undefined, () => 1, Symbol("x"), 1n, cycle]) {
      expectError(Json.stringify(value), "NotWritable");
    }
  });
});

it("nothing throws, whatever it is given", async () => {
  const bad = {
    toJSON() {
      throw new Error("mine");
    },
  };
  let deep: unknown = 1;
  for (let i = 0; i < 100_000; i++) deep = { a: deep };
  for (const format of [Json, Yaml, Toml])
    expect(format.stringify(deep as object).ok).toBeTypeOf("boolean");
  for (const value of [bad, { a: bad }, () => 1, { a: 1n }]) {
    for (const format of [Json, Yaml, Toml])
      expectError(format.stringify(value as object), "NotWritable");
  }
  const brackets = "[".repeat(200_000);
  for (const read of [Json.parse, Yaml.parse, Toml.parse, Csv.parse, Xml.parse])
    for (const text of [brackets, `a = ${brackets}`, `a: ${brackets}`, "<a>".repeat(200_000)])
      expect(read(text).ok, `${text.slice(0, 9)}`).toBeTypeOf("boolean");
  const unknown = "nope" as "gzip";
  await expectError(Compression.compress(new Uint8Array(1), unknown), "CompressionError");
  await expectError(Compression.decompress(new Uint8Array(1), unknown), "CompressionError");
  await expectError(
    Compression.compressStream([new Uint8Array(1)], unknown).toArray(),
    "CompressionError",
  );
});

describe("Utf8", () => {
  it("round-trips and decodes strictly", () => {
    for (const text of ["", "hé😀", "日本語"])
      expect(expectOk(Utf8.decode(Utf8.encode(text)))).toBe(text);
    expectError(Utf8.decode(bytes(0x61, 0xff)), "Utf8Error");
    expectError(Utf8.decode(bytes(0xf0, 0x9f)), "Utf8Error"); // truncated
  });

  it("drops a leading byte order mark unless told to keep it", () => {
    const marked = bytes(0xef, 0xbb, 0xbf, 0x61);
    expect(expectOk(Utf8.decode(marked))).toBe("a");
    expect(expectOk(Utf8.decode(marked, { keepBom: true }))).toBe("\uFEFFa");
  });
});

describe("Hex", () => {
  it("encodes text and bytes, and decodes either case", () => {
    expect(Hex.encode("hi")).toBe("6869");
    expect(Hex.encode(bytes(222, 173))).toBe("dead");
    expect(expectOk(Hex.decode("DEADbeef"))).toEqual(bytes(222, 173, 190, 239));
    for (const text of ["abc", "zz", "0x12", "12 34"]) expectError(Hex.decode(text), "HexError");
  });
});

describe("Base64", () => {
  it("uses the standard alphabet and requires padding", () => {
    expect(Base64.encode("hi?>")).toBe("aGk/Pg==");
    expect(expectOk(Base64.decode("AQ=="))).toEqual(bytes(1));
    for (const text of ["AQ", "abc", "AR==", "AQ=", "A===", "aGk_Pg", "not base64!!"]) {
      expectError(Base64.decode(text), "Base64Error");
    }
  });

  it("has a URL-safe form, with optional padding on input", () => {
    expect(Base64.encodeUrl("hi?>")).toBe("aGk_Pg");
    for (const text of ["aGk_Pg", "aGk_Pg=="])
      expect(expectOk(Base64.decodeUrl(text))).toEqual(Utf8.encode("hi?>"));
    for (const text of ["aGk/Pg==", "A"]) expectError(Base64.decodeUrl(text), "Base64Error");
  });
});

it("chains decoders, with the errors of both", () => {
  const text = (value: string) => Base64.decode(value).flatMap((data) => Utf8.decode(data));
  expectTypeOf(text).returns.toEqualTypeOf<Result<string, Base64.Base64Error | Utf8.Utf8Error>>();
  expect(expectOk(text("aMOp"))).toBe("hé");
  expectError(text(Base64.encode(bytes(0xff))), "Utf8Error");
  expectError(text("!"), "Base64Error");
});
