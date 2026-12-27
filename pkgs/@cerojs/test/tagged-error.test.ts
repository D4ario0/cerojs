import { expect, expectTypeOf, it } from "vite-plus/test";
import { defineFields } from "../src/_internal/fields.ts";
import { Result, TaggedError, Panic, isTaggedError, matchError } from "cerojs";

class Missing extends TaggedError("Missing")<{ id: string }> {}
class Denied extends TaggedError("Denied")<{
  status: number;
  message: string;
  cause: unknown;
}> {
  constructor(status: number, cause: unknown) {
    super({ status, cause, message: `Denied (${status})` });
  }
}
class Empty extends TaggedError("Empty") {}

type Failure = Missing | Denied;
const missing = new Missing({ id: "123" });
const cause = new Error("offline");
const denied = new Denied(403, cause);

it("distinguishes concrete classes and all tagged errors", () => {
  expect(missing).toBeInstanceOf(Error);
  expect(missing.name).toBe("Missing");
  expectTypeOf(missing._tag).toEqualTypeOf<"Missing">();
  expect(TaggedError.is(new Empty())).toBe(true);
  expect(isTaggedError(missing)).toBe(true);
  expect(isTaggedError({ _tag: "Missing" })).toBe(false);
  expect(Missing.is(denied)).toBe(false);
  const value: unknown = missing;
  if (!Missing.is(value)) throw new Error("guard failed");
  expectTypeOf(value).toEqualTypeOf<Missing>();
});

it("creates a failed result with fail", () => {
  const failed = Missing.fail({ id: "7" });
  expect(failed.ok).toBe(false);
  expect(failed.error).toBeInstanceOf(Missing);
  expect(failed.error.id).toBe("7");
  expectTypeOf(failed.error).toEqualTypeOf<Missing>();
  expect(Denied.fail(403, cause).error.status).toBe(403);
  expect(Empty.fail().error._tag).toBe("Empty");
  // @ts-expect-error The payload is required.
  void Missing.fail();

  const find = (id: string) => (id === "1" ? Result.ok(1) : Missing.fail({ id }));
  const found = find("2");
  if (found.ok) throw new Error("expected a failure");
  expectTypeOf(found.error).toEqualTypeOf<Missing>();
});

it("preserves the native cause and serializes error details", () => {
  expect(denied.cause).toBe(cause);
  expect(JSON.parse(JSON.stringify(denied))).toEqual({
    name: "Denied",
    _tag: "Denied",
    status: 403,
    message: "Denied (403)",
    stack: denied.stack,
    cause: { message: "offline", name: "Error", stack: cause.stack },
  });
  expect(new Denied(403, "raw").toJSON().cause).toBe("raw");
});

it("serializes the cause chain with tags, payloads, secrets and cycles", () => {
  class Outer extends TaggedError("Outer")<{ cause: unknown; key: { toJSON(): string } }> {}
  const root = new Error("socket closed", { cause: undefined });
  const inner = new Denied(401, root);
  const json = JSON.parse(
    JSON.stringify(new Outer({ cause: inner, key: { toJSON: () => "REDACTED:api" } })),
  );
  expect(json).toMatchObject({
    _tag: "Outer",
    key: "REDACTED:api",
    cause: {
      _tag: "Denied",
      status: 401,
      message: "Denied (401)",
      cause: { name: "Error", message: "socket closed" },
    },
  });
  const loop = new Error("a");
  (loop as { cause?: unknown }).cause = new Error("b", { cause: loop });
  expect(new Denied(500, loop).toJSON()).toMatchObject({
    cause: { message: "a", cause: { message: "b", cause: "[Circular]" } },
  });
});

it("serializes a Panic with its message and cause", () => {
  expect(JSON.parse(JSON.stringify(new Panic("broken", denied)))).toMatchObject({
    _tag: "Panic",
    name: "Panic",
    message: "broken",
    cause: { _tag: "Denied", status: 403 },
  });
});

it("matches exhaustively with the concrete error in each handler", () => {
  function format(error: Failure) {
    return error.match({
      Missing: (e) => e.id,
      Denied: (e) => e.status,
    });
  }
  expectTypeOf(format).returns.toEqualTypeOf<string | number>();
  expect(format(missing)).toBe("123");
  expect(format(denied)).toBe(403);
});

it("matches structural errors directly or with reusable handlers", () => {
  const handlers = { Invalid: (e: { _tag: "Invalid"; field: string }) => e.field };
  const error = { _tag: "Invalid", field: "email" } as const;
  expect(matchError(error, handlers)).toBe("email");
  expect(matchError(handlers)(error)).toBe("email");
});

it("does not catch what a handler throws", () => {
  expect(() =>
    missing.match({
      Missing: () => {
        throw cause;
      },
    }),
  ).toThrow(cause);
  expect(() =>
    matchError(missing, {
      Missing: () => {
        throw cause;
      },
    }),
  ).toThrow(cause);
});

it("short-circuits sync and async generators with the original error", async () => {
  const result = Result.gen(function* () {
    yield* missing;
    return 1;
  });
  expectTypeOf(result.error).toEqualTypeOf<Missing | undefined>();
  expect(result.error).toBe(missing);
  const asyncResult = await Result.gen(async function* () {
    yield* denied;
    return 1;
  });
  expect(asyncResult.error).toBe(denied);
});

function checkTypes(error: Failure) {
  // @ts-expect-error Missing requires an id
  new Missing();
  // @ts-expect-error Payload fields are readonly
  missing.id = "other";
  // @ts-expect-error Denied handler is required
  error.match({ Missing: () => 1 });
  // @ts-expect-error match is reserved
  class Invalid extends TaggedError("Invalid")<{ match: string }> {}
}

it("supports data-last handlers with or without parameters", () => {
  const describe = matchError({ Empty: () => "empty", Missing: (e: Missing) => e.id });
  expect(describe(new Empty())).toBe("empty");
  expect(describe(missing)).toBe("123");
  const status = matchError<Failure, number>({ Missing: () => 404, Denied: (e) => e.status });
  expect(status(denied)).toBe(403);
});

it("preserves both variants when yielding different errors", () => {
  function run(n: number) {
    return Result.gen(function* () {
      if (n < 0) yield* missing;
      if (n === 0) yield* denied;
      return n;
    });
  }
  expectTypeOf(run).returns.toEqualTypeOf<Result<number, Failure>>();
  expect(run(1).value).toBe(1);
});

it("can have a field that the engine puts on every error, as Bun does with `line`", () => {
  const error = Object.defineProperty(new Error("x"), "line", { value: 1, configurable: true });
  defineFields(error, { line: 7 }, true);
  expect(error).toMatchObject({ line: 7 });
  for (const name of ["stack", "name", "toString"])
    expect(() => defineFields(new Error("x"), { [name]: 1 }, true)).toThrow("Reserved property");
});

function checkNativeFields() {
  // @ts-expect-error Declared messages are readonly
  denied.message = "changed";
  // @ts-expect-error Declared causes are readonly
  denied.cause = undefined;
}
