import { describe, expect, expectTypeOf, it } from "vite-plus/test";
import { isTaggedError, Result, TaggedError, type DeserializeError } from "cerojs";

type Broken = Result<unknown, DeserializeError>;
import { Json } from "cerojs/encoding";
import { expectError, expectOk } from "cerojs/testing";

class Taken extends TaggedError("Taken")<{ next: number | null; at: Date; cause?: unknown }> {
  get hint() {
    return `use ${this.next}`;
  }
}
class NotFound extends TaggedError("NotFound") {}
class Denied extends TaggedError("Denied")<{ status: number; message: string }> {
  constructor(status: number) {
    super({ status, message: `Denied (${status})` });
  }
}

type Reply = Result<{ id: number }, Taken | NotFound | Denied>;
const at = new Date(0);
const taken = Taken.fail({ next: 9, at, cause: new Error("secret") }) as Reply;
const cross = <T>(data: T): T => structuredClone(data);

it("carries a value across", () => {
  const data = Result.serialize(Result.ok({ id: 1 }) as Reply);
  expect(data).toEqual({ ok: true, value: { id: 1 } });
  const result = Result.deserialize(cross(data), [Taken, NotFound, Denied]);
  expectTypeOf(result).toEqualTypeOf<
    Result<{ id: number }, Taken | NotFound | Denied | DeserializeError>
  >();
  expect(expectOk(result)).toEqual({ id: 1 });
  expect(expectOk(Result.deserialize(cross(Result.serialize(Result.ok())), []))).toBeUndefined();
});

it("sends the tag and fields as plain data, without cause or stack", () => {
  expect(Result.serialize(taken)).toStrictEqual({
    ok: false,
    error: { _tag: "Taken", next: 9, at },
  });
  expect(Result.serialize(Denied.fail(403))).toStrictEqual({
    ok: false,
    error: { _tag: "Denied", status: 403, message: "Denied (403)" },
  });
});

it("gives back a real instance of the class", () => {
  const error = expectError(
    Result.deserialize(cross(Result.serialize(taken)), [Taken, NotFound, Denied]),
    "Taken",
  );
  expectTypeOf(error).toEqualTypeOf<Taken>();
  expect(error).toBeInstanceOf(Taken);
  expect(error).toBeInstanceOf(Error);
  expect(isTaggedError(error)).toBe(true);
  expect(error).toMatchObject({ name: "Taken", next: 9, hint: "use 9", at });
  expect(error.cause).toBeUndefined();
  expect(error.stack).toContain("serialize.test.ts");
  expect(error.match({ Taken: (e) => e.next })).toBe(9);
});

it("rebuilds a class with its own constructor without calling it", () => {
  const data = cross(Result.serialize(Denied.fail(403)));
  const error = expectError(Result.deserialize(data, [Denied]), "Denied");
  expect(error).toBeInstanceOf(Denied);
  expect(error).toMatchObject({ status: 403, message: "Denied (403)" });
});

it("can be yielded and matched after crossing", () => {
  const next = Result.gen(function* () {
    return (yield* Result.deserialize(cross(Result.serialize(taken)), [Taken, NotFound, Denied]))
      .id;
  });
  expect(
    next.match({
      Ok: (id) => id,
      Taken: (e) => e.hint,
      NotFound: () => 404,
      Denied: (e) => e.status,
      DeserializeError: (e) => e.message,
    }),
  ).toBe("use 9");
});

it("goes through JSON", () => {
  const failed = Denied.fail(403);
  const data = expectOk(Json.stringify(Result.serialize(failed)).flatMap(Json.parse)) as ReturnType<
    typeof Result.serialize<typeof failed>
  >;
  expect(expectError(Result.deserialize(data, [Denied]), "Denied").status).toBe(403);
});

describe("fails when the two sides disagree", () => {
  it("on an error that is not in the list", () => {
    const data = Result.serialize(taken) as unknown as { ok: false; error: { _tag: "NotFound" } };
    const error = expectError(Result.deserialize(data, [NotFound]), "DeserializeError");
    expect(error.tag).toBe("Taken");
  });

  it("on anything that is not a serialized result", () => {
    for (const data of [
      undefined,
      null,
      1,
      {},
      { ok: false },
      { ok: false, error: {} },
      { ok: "true" },
    ]) {
      expectError(Result.deserialize(data as never, [] as never) as Broken, "DeserializeError");
    }
  });

  it("on fields that the class does not take", () => {
    const data = { ok: false, error: { _tag: "Denied", match: 1 } } as never;
    expectError(Result.deserialize(data, [Denied] as never) as Broken, "DeserializeError");
  });

  it("on an error without a tag, which arrives as Unknown", () => {
    const data = Result.serialize(Result.error("odd") as never);
    expect(data).toEqual({ ok: false, error: { _tag: "Unknown" } });
    const error = expectError(
      Result.deserialize(data as never, [Denied] as never) as Broken,
      "DeserializeError",
    );
    expect(error.tag).toBe("Unknown");
  });
});

function checkTypes() {
  // @ts-expect-error Denied has no class in the list
  Result.deserialize(Result.serialize(taken), [Taken, NotFound]);
  // @ts-expect-error only tagged errors
  Result.serialize(Result.error("odd"));
}
