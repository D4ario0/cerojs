import { expect, it, vi } from "vite-plus/test";
import { isPanic, isTaggedError, Panic, Result, TaggedError } from "cerojs";

vi.resetModules();
const other = await import("cerojs");

it("recognizes values made by another copy of cerojs", () => {
  expect(other.Result).not.toBe(Result);
  expect(Result.isResult(other.Result.ok(1))).toBe(true);
  expect(Result.isAsyncResult(other.Result.fromAsync(Promise.resolve(1)))).toBe(true);
  expect(isTaggedError(new (other.TaggedError("Missing"))())).toBe(true);
  expect(isPanic(new other.Panic("broken", undefined))).toBe(true);
});

it("does not mix up the kinds", () => {
  expect(Result.isResult(new Panic("broken", undefined))).toBe(false);
  expect(isPanic(new (TaggedError("Missing"))())).toBe(false);
  expect(Result.isAsyncResult(Result.ok(1))).toBe(false);
});

it("unwraps and stops on results and errors from another copy", async () => {
  class Missing extends other.TaggedError("Missing") {}
  expect(
    Result.gen(function* () {
      return (yield* other.Result.ok(1)) + 1;
    }).value,
  ).toBe(2);
  expect(
    Result.gen(function* () {
      yield* new Missing();
    }).error,
  ).toBeInstanceOf(Missing);
  const result = await Result.gen(async function* () {
    return (yield* other.Result.fromAsync(Promise.resolve(1))) + 1;
  });
  expect(result.value).toBe(2);
});
