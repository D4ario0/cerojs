import { describe, expect, expectTypeOf, it } from "vite-plus/test";
import * as z from "zod";
import { Result, type Schema } from "cerojs";
import { Yaml } from "cerojs/encoding";
import { expectError, expectOk } from "cerojs/testing";

const read = (text: string) => expectOk(Yaml.parse(text));
const error = (text: string) => expectError(Yaml.parse(text), "YamlError");

describe("parse", () => {
  it("reads maps, lists and scalars, nested in both styles", () => {
    expect(
      read(`
# a comment
name: "std" # another
ports: [3000, 3001,]
env: { DEBUG: true, LEVEL: }
servers:
  - host: a
    tags:
    - x
    - y
  - host: b
`),
    ).toEqual({
      name: "std",
      ports: [3000, 3001],
      env: { DEBUG: true, LEVEL: null },
      servers: [{ host: "a", tags: ["x", "y"] }, { host: "b" }],
    });
    expect(read("")).toBeNull();
    expect(read("plain text")).toBe("plain text");
  });

  it("follows the core schema: only true and false are booleans, and dates are text", () => {
    expect(
      read(
        "[true, False, yes, no, on, null, ~, 012, 0x1F, 0o17, 1.5e3, .inf, -.INF, 1_000, 2026-10-21, 1:20]",
      ),
    ).toEqual([
      true,
      false,
      "yes",
      "no",
      "on",
      null,
      null,
      12,
      31,
      15,
      1500,
      Infinity,
      -Infinity,
      "1_000",
      "2026-10-21",
      "1:20",
    ]);
    expect(read("[!!str 010, !!int '42', !!float 1]")).toEqual(["010", 42, 1]);
  });

  it("reads quoted, folded and literal text", () => {
    expect(read("a: \"x\\ty\\u00e9\"\nb: 'it''s'\nc: one\n  two\n\n  three")).toEqual({
      a: "x\tyé",
      b: "it's",
      c: "one two\nthree",
    });
    expect(read("a: |\n  x\n    y\n\nb: >-\n  x\n  y\n\n  z\n")).toEqual({
      a: "x\n  y\n",
      b: "x y\nz",
    });
  });

  it("resolves anchors, aliases and merge keys", () => {
    expect(read("base: &b { a: 1, b: 2 }\nc: *b\nd:\n  <<: *b\n  b: 3")).toEqual({
      base: { a: 1, b: 2 },
      c: { a: 1, b: 2 },
      d: { a: 1, b: 3 },
    });
  });

  it("keeps __proto__ and toString as ordinary keys", () => {
    const value = read("__proto__: { admin: true }\ntoString: 1") as Record<string, unknown>;
    expect(Object.keys(value)).toEqual(["__proto__", "toString"]);
    expect(Object.getPrototypeOf(value)).toBe(Object.prototype);
    expect((value as { admin?: unknown }).admin).toBeUndefined();
  });

  it("says what is wrong, and on which line", () => {
    for (const [text, line, part] of [
      ["a: 1\nb: [1,", 2, "Expected"],
      ["a: 1\na: 2", 2, "Duplicate key 'a'"],
      ["[a, , b]", 1, "Expected a value"],
      ["a:\n  b: 1\n c: 2", 3, "indentation"],
      ["a:\n\tb: 1", 2, "Tabs"],
      ["a: 1\nb: *x", 2, "Unknown alias '*x'"],
      ['a: 1\nb: 2\nc: "x', 3, "Unterminated"],
      ["a: !custom 1", 1, "Unsupported YAML tag '!custom'"],
      ["? a\n: b", 1, "explicit keys"],
      ["a: 1\n---\nb: 2", 2, "Yaml.parseAll"],
      ["a: &a [*a]", 1, "Unknown alias"],
      ["[\n1,\n2\n}", 4, "Expected"],
      ['a: "\\UFFFFFFFF"', 1, "code point"],
    ] as const) {
      const failure = error(text);
      expect(failure.line, text).toBe(line);
      expect(failure.message, text).toContain(`Line ${line}: `);
      expect(failure.message, text).toContain(part);
    }
  });

  it("refuses aliases that expand to a huge value", () => {
    const names = "abcdefghij";
    const bomb = [
      `a: &a [${Array(10).fill("lol")}]`,
      ...[...names.slice(1)].map(
        (name, i) => `${name}: &${name} [${Array(10).fill(`*${names[i]}`)}]`,
      ),
    ].join("\n");
    expect(error(bomb).message).toContain("aliases repeat more than");
    expect(
      error("a: &a {}\nb:\n" + Array.from({ length: 100_001 }, () => "- *a").join("\n")).message,
    ).toContain("aliases");
    expect(Object.keys(read(bomb.split("\n").slice(0, 3).join("\n")) as object)).toEqual([
      "a",
      "b",
      "c",
    ]);
    expect(error("[".repeat(2_000)).message).toContain("nesting depth");
  });
});

it("parseAll reads every document", () => {
  expect(expectOk(Yaml.parseAll("a: 1\n---\nb: 2\n...\n"))).toEqual([{ a: 1 }, { b: 2 }]);
  expect(expectOk(Yaml.parseAll(""))).toEqual([]);
  expectError(Yaml.parseAll("a: 1\n---\nb: ["), "YamlError");
});

it("decode validates in the same step", () => {
  const Config = z.object({
    port: z.number(),
    hosts: z.array(z.string()),
  });
  const result = Yaml.decode(Config, "port: 8080\nhosts: [a, b]");
  expectTypeOf(result).toEqualTypeOf<
    Result<{ port: number; hosts: string[] }, Yaml.YamlError | Schema.SchemaError>
  >();
  expect(expectOk(result)).toEqual({ port: 8080, hosts: ["a", "b"] });
  expect(
    expectError(Yaml.decode(Config, "port: high\nhosts: []"), "SchemaError").message,
  ).toContain("port: ");
  expectError(Yaml.decode(Config, "port: ["), "YamlError");
});

describe("stringify", () => {
  it("writes block style, and quotes text that would change type", () => {
    expect(
      expectOk(
        Yaml.stringify({
          name: "std",
          version: "1",
          on: "yes",
          date: "2026-10-21",
          empty: "",
          list: [1, [], {}],
          nested: [{ a: 1, b: [true] }],
          text: "one\ntwo\n",
          skip: undefined,
          when: new Date(0),
          "<<": null,
          "a: b": "# no",
        }),
      ),
    ).toBe(`name: std
version: "1"
"on": "yes"
date: "2026-10-21"
empty: ""
list:
  - 1
  - []
  - {}
nested:
  - a: 1
    b:
      - true
text: |
  one
  two
when: "1970-01-01T00:00:00.000Z"
"<<": null
"a: b": "# no"
`);
    expect(expectOk(Yaml.stringify({ a: [1] }, { indent: 4 }))).toBe("a:\n    - 1\n");
    expect(expectOk(Yaml.stringifyAll([{ a: 1 }, ["b"]]))).toBe("a: 1\n---\n- b\n");
  });

  it("reads back what it wrote", () => {
    const parts = [
      "a",
      " ",
      "\n",
      ":",
      "#",
      "-",
      "'",
      '"',
      "é😀",
      "\t",
      "\\",
      "true",
      "1",
      "~",
      "\u0001",
      "\r",
      "|",
      "\uFEFF",
      "\uD800",
    ];
    let seed = 1;
    const int = (n: number) => (
      (seed = (Math.imul(seed, 1103515245) + 12345) >>> 0),
      (seed >>> 8) % n
    );
    const text = () => Array.from({ length: int(5) }, () => parts[int(parts.length)]).join("");
    const value = (depth: number): unknown => {
      const kind = int(depth > 0 ? 6 : 4);
      if (kind === 4) return Array.from({ length: int(4) }, () => value(depth - 1));
      if (kind === 5)
        return Object.fromEntries(Array.from({ length: int(4) }, () => [text(), value(depth - 1)]));
      return [text(), int(100) / 4 - 9, null, int(2) === 1][kind];
    };
    for (let i = 0; i < 3_000; i++) {
      const original = value(3);
      expect(read(expectOk(Yaml.stringify(original))), expectOk(Yaml.stringify(original))).toEqual(
        original,
      );
    }
  });

  it("panics on a value with no YAML form, and says where", () => {
    const cycle: { a: unknown[] } = { a: [] };
    cycle.a.push(cycle);
    expect(expectError(Yaml.stringify(cycle), "NotWritable").message).toContain(
      "circular reference at value.a[0]",
    );
    for (const value of [
      { id: 1n },
      { f: () => 1 },
      { s: Symbol("x") },
      { m: new Map() },
      undefined,
    ]) {
      expectError(Yaml.stringify(value), "NotWritable");
    }
  });
});
