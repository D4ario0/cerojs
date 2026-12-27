import { describe, expect, it } from "vite-plus/test";
import { expectError, expectOk } from "cerojs/testing";
import { Str } from "cerojs/utils";

describe("cases", () => {
  it("splits words at separators, capitals and acronyms", () => {
    expect(Str.words("parseHTTPServer_v2.fooBar 42px")).toEqual([
      "parse",
      "HTTP",
      "Server",
      "v2",
      "foo",
      "Bar",
      "42px",
    ]);
    expect(Str.words("Año e\u0301Name 東京")).toEqual(["Año", "e\u0301", "Name", "東京"]);
    expect(Str.words("-- 😃")).toEqual([]);
  });

  it.each([
    ["user_id", "userId", "UserId", "user_id", "user-id", "USER_ID"],
    ["HTTPServer", "httpServer", "HttpServer", "http_server", "http-server", "HTTP_SERVER"],
    ["api-v2 xml", "apiV2Xml", "ApiV2Xml", "api_v2_xml", "api-v2-xml", "API_V2_XML"],
    ["  Año Nuevo ", "añoNuevo", "AñoNuevo", "año_nuevo", "año-nuevo", "AÑO_NUEVO"],
    ["", "", "", "", "", ""],
  ])("converts %j", (text, camel, pascal, snake, kebab, constant) => {
    expect([
      Str.camelCase(text),
      Str.pascalCase(text),
      Str.snakeCase(text),
      Str.kebabCase(text),
      Str.constantCase(text),
    ]).toEqual([camel, pascal, snake, kebab, constant]);
    for (const result of [camel, pascal, snake, kebab, constant])
      expect(Str.snakeCase(result)).toBe(snake);
  });

  it("changes only the first character, surrogate pairs included", () => {
    expect([
      Str.capitalize("hELLO"),
      Str.capitalize("𐐨foo"),
      Str.uncapitalize("HTTP"),
      Str.capitalize(""),
    ]).toEqual(["HELLO", "𐐀foo", "hTTP", ""]);
  });
});

describe("slugs", () => {
  it.each([
    ["Año Nuevo", "ano-nuevo"],
    ["  ¡Hola, Mundo!  ", "hola-mundo"],
    ["Crème brûlée!", "creme-brulee"],
    ["iPhone 15 Pro", "iphone-15-pro"],
    ["Don't stop", "dont-stop"],
    ["Straße Ærø Łódź", "strasse-aero-lodz"],
    ["ＡＢＣ", "abc"],
    ["a東京b", "a-b"],
    ["東京", ""],
    ["", ""],
    ["v2_API", "v2-api"],
  ])("slugify(%j) is %j", (text, slug) => {
    expect(Str.slugify(text)).toBe(slug);
    expect(Str.slugify(slug)).toBe(slug);
    expect(Str.isSlug(slug)).toBe(slug !== "");
  });

  it("isSlug and isDigits are strict", () => {
    for (const text of ["a", "123", "a-b_c2"]) expect(Str.isSlug(text)).toBe(true);
    for (const text of ["", "-a", "a_", "a--b", "A", "a b", "año", "a\n"])
      expect(Str.isSlug(text)).toBe(false);
    expect(Str.isDigits("009")).toBe(true);
    for (const text of ["", "-1", "1.2", "7\n", "９", "٣"]) expect(Str.isDigits(text)).toBe(false);
  });
});

describe("lines", () => {
  it("splits at every kind of break", () => {
    expect(Str.lines("a\r\n\r b\n\nc\n")).toEqual(["a", "", " b", "", "c"]);
    expect([Str.lines(""), Str.lines("\n"), Str.lines("a")]).toEqual([[], [""], ["a"]]);
  });

  it("dedent removes the shared indentation", () => {
    expect(Str.dedent("\n    SELECT *\n      FROM users\n\n    LIMIT 1\n  ")).toBe(
      "SELECT *\n  FROM users\n\nLIMIT 1",
    );
    expect(Str.dedent("a\n  b")).toBe("a\n  b");
    expect(Str.dedent("\t\tx\n\t y")).toBe("\tx\n y");
    expect(Str.dedent("")).toBe("");
  });
});

describe("lengths", () => {
  it("truncate counts the suffix and keeps characters whole", () => {
    expect(expectOk(Str.truncate("Hello, world", 8))).toBe("Hello, …");
    expect(expectOk(Str.truncate("Hi", 2))).toBe("Hi");
    expect(expectOk(Str.truncate("abcdef", 4, "..."))).toBe("a...");
    expect([
      expectOk(Str.truncate("abc", 1)),
      expectOk(Str.truncate("abc", 0)),
      expectOk(Str.truncate("abcdef", 2, "...")),
    ]).toEqual(["…", "", ".."]);
    expect(expectOk(Str.truncate("a😀bc", 3))).toBe("a…");
    expect(expectOk(Str.truncate("a😀bc", 4))).toBe("a😀…");
    for (const max of [-1, 0.5, Number.NaN, Infinity])
      expectError(Str.truncate("ab", max), "InvalidLength");
  });

  it("chunks join back to the text", () => {
    expect(expectOk(Str.chunks("ab\ncd", 2))).toEqual(["ab", "\nc", "d"]);
    expect(expectOk(Str.chunks("", 2))).toEqual([]);
    expect(expectOk(Str.chunks("a😀b😀", 2))).toEqual(["a", "😀", "b", "😀"]);
    for (const size of [0, 1, 1.5, Number.NaN]) expectError(Str.chunks("a", size), "InvalidLength");
  });
});
