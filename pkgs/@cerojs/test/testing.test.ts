import { expect, expectTypeOf, it } from "vite-plus/test";
import { Result, TaggedError, type AsyncResult } from "cerojs";
import { expectError, expectOk } from "cerojs/testing";

class NotFound extends TaggedError("NotFound")<{ id: number }> {}
class Offline extends TaggedError("Offline")<{ message: string }> {}

const find = (id: number): Result<{ id: number }, NotFound | Offline> =>
  id > 0
    ? Result.ok({ id })
    : Result.error(id === 0 ? NotFound.make({ id }) : Offline.make({ message: "no network" }));
const findAsync = (id: number): AsyncResult<{ id: number }, NotFound | Offline> =>
  Result.fromAsync(Promise.resolve(find(id)));

const failure = (run: () => unknown): Error => {
  try {
    run();
  } catch (e) {
    return e as Error;
  }
  throw new Error("did not fail");
};

it("returns the value or the error, typed", () => {
  const value = expectOk(find(1));
  expectTypeOf(value).toEqualTypeOf<{ id: number }>();
  expect(value).toEqual({ id: 1 });

  const any = expectError(find(0));
  expectTypeOf(any).toEqualTypeOf<NotFound | Offline>();
  const error = expectError(find(0), "NotFound");
  expectTypeOf(error).toEqualTypeOf<NotFound>();
  expect(error.id).toBe(0);
  expect(expectError(Result.error("odd"))).toBe("odd");
});

it("takes an AsyncResult or a promise of a result", async () => {
  const pending = expectOk(findAsync(1));
  expectTypeOf(pending).toEqualTypeOf<Promise<{ id: number }>>();
  expect(await pending).toEqual({ id: 1 });
  const error = expectError(Promise.resolve(find(0)), "NotFound");
  expectTypeOf(error).toEqualTypeOf<Promise<NotFound>>();
  expect((await error).id).toBe(0);
  await expect(expectOk(findAsync(-1))).rejects.toThrow("Expected Ok, got Offline: no network");
});

it("says what it got, and keeps the original error as cause", () => {
  const error = failure(() => expectOk(find(-1)));
  expect(error.message).toBe("Expected Ok, got Offline: no network");
  expect(error.cause).toBeInstanceOf(Offline);
  expect(failure(() => expectError(find(1))).message).toBe('Expected an error, got Ok: {"id":1}');
  expect(failure(() => expectError(find(1), "NotFound")).message).toBe(
    'Expected NotFound, got Ok: {"id":1}',
  );
  expect(failure(() => expectError(find(-1), "NotFound")).message).toBe(
    "Expected NotFound, got Offline: no network",
  );
  expect(failure(() => expectError(Result.ok(1n))).message).toBe("Expected an error, got Ok: 1");
});

it("points at the test, not at cerojs", async () => {
  const top = (e: Error) => e.stack!.split("\n").find((line) => line.includes("    at "));
  expect(top(failure(() => expectOk(find(0))))).toContain("testing.test.ts");
  const rejected = await (async () => {
    try {
      await expectOk(findAsync(0));
    } catch (e) {
      return e as Error;
    }
  })();
  expect(rejected!.stack).toContain("testing.test.ts");
});

function checkTypes() {
  // @ts-expect-error Gone is not one of its errors
  expectError(find(0), "Gone");
  // @ts-expect-error nor when it is async
  expectError(findAsync(0), "Gone");
}
