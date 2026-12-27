import { describe, expect, expectTypeOf, it } from "vite-plus/test";
import { AsyncResult, Result, TaggedError, Unknown } from "cerojs";

class BadLink extends TaggedError("BadLink")<{ url: string; cause?: unknown }> {
  get host() {
    return new URL(this.url).host;
  }
}
class Expired extends TaggedError("Expired") {}
class Denied extends TaggedError("Denied")<{ status: number }> {
  constructor(status: number) {
    super({ status });
  }
}

type Failure = BadLink | Expired;
const open = (n: number): Result<number, Failure> =>
  n > 0
    ? Result.ok(n)
    : Result.error(n === 0 ? BadLink.make({ url: "https://a.dev/x" }) : Expired.make());
const openAsync = (n: number) => Result.fromAsync(Promise.resolve(open(n)));

describe("make", () => {
  it("creates an instance of the class it is called on", () => {
    const cause = new Error("dns");
    const error = BadLink.make({ url: "https://a.dev/x", cause });
    expectTypeOf(error).toEqualTypeOf<BadLink>();
    expect(error).toBeInstanceOf(BadLink);
    expect(error).toMatchObject({ _tag: "BadLink", host: "a.dev", cause });
  });

  it("takes the arguments of a custom constructor", () => {
    expect(Denied.make(403).status).toBe(403);
  });

  it("can be yielded", () => {
    const result = Result.gen(function* () {
      yield* Expired.make();
      return 1;
    });
    expectTypeOf(result).toEqualTypeOf<Result<number, Expired>>();
    expect(result.error).toBeInstanceOf(Expired);
  });
});

describe("match", () => {
  const show = (n: number) =>
    open(n).match({
      Ok: (value) => value * 2,
      BadLink: (e) => e.host,
      Expired: () => null,
    });

  it("runs the case for the outcome and infers every return type", () => {
    expectTypeOf(show).returns.toEqualTypeOf<number | string | null>();
    expect([show(2), show(0), show(-1)]).toEqual([4, "a.dev", null]);
  });

  it("resolves on an AsyncResult, with sync and async cases", async () => {
    const run = (n: number) =>
      openAsync(n).match({
        Ok: async (value) => value * 2,
        BadLink: (e) => e.host,
        Expired: () => null,
      });
    expectTypeOf(run).returns.toEqualTypeOf<Promise<number | string | null>>();
    expect([await run(2), await run(0), await run(-1)]).toEqual([4, "a.dev", null]);
  });

  it("sends every failure without a case to Unknown, with the original as cause", () => {
    const run = (n: number) =>
      open(n).match({
        Ok: () => "ok",
        BadLink: (e) => e.host,
        Unknown: (e) => {
          expectTypeOf(e).toEqualTypeOf<Unknown<Failure>>();
          return e;
        },
      });
    expect([run(1), run(0)]).toEqual(["ok", "a.dev"]);
    const unknown = run(-1);
    expect(unknown).toBeInstanceOf(Unknown);
    expect(unknown).toMatchObject({ _tag: "Unknown", cause: { _tag: "Expired" } });
    expect(JSON.parse(JSON.stringify(unknown))).toMatchObject({
      _tag: "Unknown",
      cause: { _tag: "Expired" },
    });
  });

  it("handles errors without a tag through Unknown", async () => {
    const odd = Result.error("odd") as Result<number, "odd" | Expired>;
    expect(odd.match({ Ok: () => null, Unknown: (e) => e.cause })).toBe("odd");
    const native = new Error("offline");
    const failed = Result.fromAsync(Promise.resolve(Result.error(native) as Result<number, Error>));
    expect(await failed.match({ Ok: () => null, Unknown: (e) => e.cause })).toBe(native);
  });

  it("passes an Unknown that is already the error on without wrapping it", () => {
    const error = Unknown.make({ cause: "why" });
    const result = Result.error(error) as Result<number, Unknown | Expired>;
    expect(result.match({ Ok: () => null, Expired: () => null, Unknown: (e) => e })).toBe(error);
  });

  it("works the same on an error", () => {
    const failure = Expired.make() as Failure;
    expect(failure.match({ BadLink: () => "link", Unknown: (e) => e.cause })).toBe(failure);
  });

  it("works where the error type is a parameter", () => {
    const orNull = <T, E>(result: Result<T, E>) =>
      (result as Result<unknown, unknown>).match({ Ok: (v) => v, Unknown: () => null });
    expect([orNull(open(1)), orNull(open(0))]).toEqual([1, null]);
  });

  it("needs no case for a side that cannot happen", () => {
    expect(Result.ok(1).match({ Ok: (n) => n })).toBe(1);
    expect(Expired.fail().match({ Expired: (e) => e._tag })).toBe("Expired");
  });

  it("does not catch what a case throws", async () => {
    const redirect = new Response(null, { status: 302 });
    const cases = {
      Ok: () => {
        throw redirect;
      },
      BadLink: () => 1,
      Expired: () => 1,
    };
    let thrown: unknown;
    try {
      open(1).match(cases);
    } catch (e) {
      thrown = e;
    }
    expect(thrown).toBe(redirect);
    await expect(openAsync(1).match(cases)).rejects.toBe(redirect);
  });

  it("throws on an error the types did not mention", () => {
    const untyped = Denied.fail(403) as unknown as Result<number, Expired>;
    expect(() => untyped.match({ Ok: () => 1, Expired: () => 2 })).toThrow(TypeError);
  });
});

function checkTypes(async: AsyncResult<number, Failure>) {
  // @ts-expect-error url is required
  BadLink.make({});
  // @ts-expect-error unknown field
  BadLink.make({ url: "x", nope: 1 });
  // @ts-expect-error Ok is reserved for Result.match
  TaggedError("Ok");
  // @ts-expect-error Unknown is reserved for match
  TaggedError("Unknown");
  // @ts-expect-error Ok is missing
  open(1).match({ Unknown: () => 1 });
  // @ts-expect-error errors without a tag need Unknown
  (Result.error("odd") as Result<number, "odd">).match({ Ok: () => 1 });
  // @ts-expect-error Denied cannot happen, with or without Unknown
  open(1).match({ Ok: () => 1, Denied: () => 1, Unknown: () => 1 });
  // @ts-expect-error BadLink is missing
  (Expired.make() as Failure).match({ Expired: () => 1 });
  // @ts-expect-error Expired is missing
  open(1).match({ Ok: () => 1, BadLink: () => 1 });
  // @ts-expect-error Ok is missing
  open(1).match({ BadLink: () => 1, Expired: () => 1 });
  // @ts-expect-error Expired is missing
  async.match({ Ok: () => 1, BadLink: () => 1 });
  // @ts-expect-error Denied cannot happen
  open(1).match({ Ok: () => 1, BadLink: () => 1, Expired: () => 1, Denied: () => 1 });
}

it("Result.try covers throwing steps inside a chain", async () => {
  class BadJson extends TaggedError("BadJson")<{ cause: unknown }> {}
  const parse = (text: string) =>
    Result.try(
      () => JSON.parse(text) as number,
      (cause) => BadJson.make({ cause }),
    );
  const result = Result.ok("{").flatMap(parse);
  expectTypeOf(result).toEqualTypeOf<Result<number, BadJson>>();
  expect(result.error).toBeInstanceOf(BadJson);

  const rejected = await Result.try(
    () => Promise.reject(new Error("offline")),
    (cause) => BadJson.make({ cause }),
  );
  expect(rejected.error).toMatchObject({ _tag: "BadJson", cause: { message: "offline" } });
});
