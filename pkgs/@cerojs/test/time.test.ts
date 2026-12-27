import { gzipSync } from "node:zlib";
import { Miniflare, convertV4MiniflareOptions } from "miniflare";
import { afterEach, describe, expect, expectTypeOf, it, vi } from "vite-plus/test";
import { Result } from "cerojs";
import { Logger } from "cerojs/logging";
import { Temporal } from "cerojs/time";
import { bundle } from "./support/bundle.ts";

afterEach(() => {
  vi.unstubAllGlobals();
  vi.resetModules();
});

/** What the app does with dates. */
function check(T: typeof Temporal) {
  const at = T.Instant.from("2026-12-08T04:59:59.123Z").toZonedDateTimeISO("America/Guayaquil");
  return [
    at.toPlainDate().toString(),
    at.toString({ smallestUnit: "second", timeZoneName: "never" }),
    at.startOfDay().toInstant().toString(),
    T.PlainDate.from("2026-01-31").add({ months: 1 }).toString(),
    T.PlainDate.from("2027-07-06").toLocaleString("es-EC", { dateStyle: "long" }),
    JSON.stringify({ day: T.PlainDate.from("2026-02-10") }),
  ];
}
const expected = [
  "2026-12-07",
  "2026-12-07T23:59:59-05:00",
  "2026-12-07T05:00:00Z",
  "2026-02-28",
  "6 de julio de 2027",
  '{"day":"2026-02-10"}',
];

describe("Temporal", () => {
  it("is the runtime's own where there is one", () => {
    const { Temporal: native } = globalThis as { Temporal?: unknown };
    if (native) expect(Temporal).toBe(native);
    expect(check(Temporal)).toEqual(expected);
  });

  it("is the polyfill where there is none, with the same answers", async () => {
    const { Temporal: native } = globalThis as { Temporal?: unknown };
    vi.stubGlobal("Temporal", undefined);
    vi.resetModules();
    const { Temporal: polyfill } = await import("cerojs/time");
    expect(polyfill).toBeDefined();
    if (native) expect(polyfill).not.toBe(native);
    expect(check(polyfill)).toEqual(expected);

    const lines: unknown[] = [];
    Logger.make({ sink: { write: (line) => lines.push(line) } }).info("m", {
      day: polyfill.PlainDate.from("2026-02-10"),
    });
    expect(lines[0]).toMatchObject({ day: "2026-02-10" });
  });

  it("is a type too, and reads text through Result.try", () => {
    const read = (text: string) =>
      Result.try(
        () => Temporal.PlainDate.from(text),
        () => "BadDate" as const,
      );
    expectTypeOf(read).returns.toEqualTypeOf<Result<Temporal.PlainDate, "BadDate">>();
    expect(read("2026-02-28").getOrThrow().day).toBe(28);
    expect(read("2026-02-30").errorOrNull()).toBe("BadDate");
  });
});

it("leaves the polyfill out with the temporal condition", async () => {
  const code = await bundle(
    'import { Temporal } from "cerojs/time"; console.log(Temporal);',
    true,
    ["temporal"],
  );
  expect(gzipSync(code).length).toBeLessThan(700);
});

describe("on Workers", () => {
  const script = `import { Temporal } from "cerojs/time";
    const check = ${check.toString()};
    export default { fetch: () => Response.json([Temporal === globalThis.Temporal, check(Temporal)]) };`;
  const run = async (
    code: Uint8Array,
    compatibilityDate: string,
    compatibilityFlags: string[] = [],
  ) => {
    const mf = new Miniflare(
      convertV4MiniflareOptions({
        modules: true,
        script: new TextDecoder().decode(code),
        compatibilityDate,
        compatibilityFlags,
      }),
    );
    try {
      return await (await mf.dispatchFetch("http://worker/")).json();
    } finally {
      await mf.dispose();
    }
  };

  it("is the native one, without the polyfill in the bundle", async () => {
    const code = await bundle(script, true, ["workerd"]);
    expect(gzipSync(code).length).toBeLessThan(1200);
    expect(await run(code, "2026-12-01")).toEqual([true, expected]);
    expect(await run(code, "2026-01-01", ["temporal"])).toEqual([true, expected]);
  });

  it("says what is missing with an older compatibility date", async () => {
    await expect(run(await bundle(script, true, ["workerd"]), "2026-01-01")).rejects.toThrow();
    vi.stubGlobal("Temporal", undefined);
    await expect(import("../src/time/native.ts")).rejects.toThrow(
      "compatibility date of 2026-12-01",
    );
  });

  it("works with the polyfill when a bundler does not know the condition", async () => {
    expect(await run(await bundle(script, true), "2026-01-01")).toEqual([false, expected]);
  });
});
