import { describe, expect, expectTypeOf, it } from "vite-plus/test";
import * as z from "zod";
import { Result, type Schema } from "cerojs";
import { Toml } from "cerojs/encoding";
import { expectError, expectOk } from "cerojs/testing";

const read = (text: string) => expectOk(Toml.parse(text));

describe("parse", () => {
  it("reads tables, arrays of tables and inline values", () => {
    expect(
      read(`
title = "x" # a comment
port = 8_080
ratio = 1.5e3
flags = [true, false,]
hex = 0xFF
site."google.com" = 'a\\b'

[server]
hosts = [
  "a",
  "b", # last
]
limits = { cpu = 1, mem.max = 2 }

[server.tls]
on = true

[[items]]
id = 1
[[items]]
id = 2
[items.extra]
x = -0
`),
    ).toEqual({
      title: "x",
      port: 8080,
      ratio: 1500,
      flags: [true, false],
      hex: 255,
      site: { "google.com": "a\\b" },
      server: { hosts: ["a", "b"], limits: { cpu: 1, mem: { max: 2 } }, tls: { on: true } },
      items: [{ id: 1 }, { id: 2, extra: { x: 0 } }],
    });
    expect(read("")).toEqual({});
  });

  it("reads dates: a moment is a Date, a local date or time is text", () => {
    expect(
      read(
        "a = 2026-10-21T10:30:00-05:00\nb = 2026-10-21 15:30:00Z\nc = 2026-10-21\nd = 10:30\ne = 2026-10-21T10:30:00.5",
      ),
    ).toEqual({
      a: new Date("2026-10-21T15:30:00Z"),
      b: new Date("2026-10-21T15:30:00Z"),
      c: "2026-10-21",
      d: "10:30:00",
      e: "2026-10-21T10:30:00.5",
    });
    for (const text of ["a = 2026-02-30", "a = 25:00:00", "a = 2026-10-21T10:30:00+25:00"])
      expectError(Toml.parse(text), "TomlError");
  });

  it("reads every kind of string", () => {
    expect(
      read('a = "x\\t\\u00e9\\x41"\nb = """\none \\\n   two\n"q" """\nc = \'\'\'\n\\d\n\'\'\''),
    ).toEqual({ a: "x\téA", b: 'one two\n"q" ', c: "\\d\n" });
  });

  it("keeps __proto__ and toString as ordinary keys", () => {
    const value = read("[__proto__]\nadmin = true\n[toString]\na = 1\n[constructor.b]\nc = 2");
    expect(Object.keys(value)).toEqual(["__proto__", "toString", "constructor"]);
    expect(Object.getPrototypeOf(value)).toBe(Object.prototype);
    expect(value.admin).toBeUndefined();
  });

  it("says what is wrong, and where", () => {
    for (const [text, line, column, part] of [
      ["a = 1\nb = ", 2, 5, "Expected a value"],
      ["a = 1\na = 2", 2, 6, "Cannot redefine existing key 'a'"],
      ["[t]\n[t]", 2, 4, "Cannot redefine table 't'"],
      ["n = 9007199254740993", 1, 21, "out of range"],
      ['a = "x', 1, 7, "Unterminated"],
      ["a = 1 b = 2", 1, 7, "end of the line"],
      ["a = {b = 1}\n[a.c]", 2, 6, "Cannot redefine"],
    ] as const) {
      const error = expectError(Toml.parse(text), "TomlError");
      expect([error.line, error.column], text).toEqual([line, column]);
      expect(error.message).toContain(part);
      expect(error.message).toContain(`Line ${line}, column ${column}: `);
    }
  });
});

it("decode validates in the same step", () => {
  const Config = z.object({
    port: z.number(),
  });
  const result = Toml.decode(Config, "port = 8080");
  expectTypeOf(result).toEqualTypeOf<
    Result<{ port: number }, Toml.TomlError | Schema.SchemaError>
  >();
  expect(expectOk(result)).toEqual({ port: 8080 });
  expectError(Toml.decode(Config, 'port = "x"'), "SchemaError");
  expectError(Toml.decode(Config, "port ="), "TomlError");
});

describe("stringify", () => {
  it("writes plain values before nested tables", () => {
    expect(
      expectOk(
        Toml.stringify({
          server: { tls: { on: true }, port: 8080, hosts: ["a", "b"] },
          title: 'say "hi"',
          items: [{ id: 1, tags: [{ n: 1 }] }, {}],
          only: { nested: { a: 1 } },
          empty: {},
          mixed: [1, { a: "x" }, []],
          text: "one\ntwo",
          when: new Date(0),
          "a b": undefined,
          "c d": 1.5,
        }),
      ),
    ).toBe(`title = "say \\"hi\\""
mixed = [1, { a = "x" }, []]
text = """
one
two"""
when = 1970-01-01T00:00:00.000Z
"c d" = 1.5

[server]
port = 8080
hosts = ["a", "b"]

[server.tls]
on = true

[[items]]
id = 1

[[items.tags]]
n = 1

[[items]]

[only.nested]
a = 1

[empty]
`);
    expect(expectOk(Toml.stringify({}))).toBe("");
  });

  it("reads back what it wrote", () => {
    const parts = [
      "a",
      " ",
      "\n",
      '"',
      '"""',
      "'",
      "\\",
      "é😀",
      "\t",
      "\r",
      "\u0001",
      ".",
      "#",
      "=",
      "\u007F",
    ];
    let seed = 1;
    const int = (n: number) => (
      (seed = (Math.imul(seed, 1103515245) + 12345) >>> 0),
      (seed >>> 8) % n
    );
    const text = () => Array.from({ length: int(5) }, () => parts[int(parts.length)]).join("");
    const table = (depth: number): object =>
      Object.fromEntries(Array.from({ length: int(5) }, () => [text(), value(depth - 1)]));
    const value = (depth: number): unknown => {
      const kind = int(depth > 0 ? 7 : 5);
      if (kind === 5) return Array.from({ length: int(4) }, () => value(depth - 1));
      if (kind === 6) return table(depth);
      return [
        text(),
        int(100) / 4 - 9,
        int(2) === 1,
        new Date(int(1e9) * 1000),
        [1e21, -0, Infinity, 2 ** 60, 1e-7][int(5)],
      ][kind];
    };
    for (let i = 0; i < 3_000; i++) {
      const original = table(4);
      expect(read(expectOk(Toml.stringify(original))), expectOk(Toml.stringify(original))).toEqual(
        original,
      );
    }
  });

  it("panics on a value with no TOML form, and says where", () => {
    const cycle: { a: { b?: unknown } } = { a: {} };
    cycle.a.b = cycle;
    expect(expectError(Toml.stringify(cycle), "NotWritable").message).toContain(
      "circular reference at a.b",
    );
    expect(expectError(Toml.stringify({ a: { b: [null] } }), "NotWritable").message).toContain(
      "there is no null in TOML at a.b.0",
    );
    for (const value of [
      [],
      { a: 1n },
      { a: () => 1 },
      { a: new Map() },
      { a: new Date(Number.NaN) },
      new Date(),
    ]) {
      expectError(Toml.stringify(value), "NotWritable");
    }
  });
});
