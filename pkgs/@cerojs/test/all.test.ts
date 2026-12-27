import { expect, expectTypeOf, it } from "vite-plus/test";
import { AsyncResult, Result, TaggedError } from "cerojs";
import { expectError, expectOk } from "cerojs/testing";

class NotFound extends TaggedError("NotFound") {}
class Offline extends TaggedError("Offline") {}

const wait = (ms: number) => new Promise<void>((resolve) => setTimeout(resolve, ms));
const user = Result.fn("user")(async function* (id: number) {
  await wait(5);
  if (id < 0) return yield* NotFound.make();
  return { id };
});
const orders = Result.fn("orders")(async function* (online: boolean) {
  if (!online) return yield* Offline.make();
  return ["a", "b"];
});

it("returns a tuple of values, with the errors of every item", async () => {
  const all = Result.all([user(1), orders(true)]);
  expectTypeOf(all).toEqualTypeOf<AsyncResult<[{ id: number }, string[]], NotFound | Offline>>();
  expect(all).toBeInstanceOf(AsyncResult);
  expect(await expectOk(all)).toEqual([{ id: 1 }, ["a", "b"]]);
});

it("destructures inside Result.fn", async () => {
  const load = Result.fn("load")(async function* (id: number, online: boolean) {
    const [found, list] = yield* Result.all([user(id), orders(online)]);
    return found.id + list.length;
  });
  expectTypeOf(load).returns.toEqualTypeOf<AsyncResult<number, NotFound | Offline>>();
  expect(await expectOk(load(1, true))).toBe(3);
  await expectError(load(1, false), "Offline");
});

it("combines a list of any length", async () => {
  const users = Result.all([1, 2, 3].map((id) => user(id)));
  expectTypeOf(users).toEqualTypeOf<AsyncResult<{ id: number }[], NotFound>>();
  expect(await expectOk(users)).toEqual([{ id: 1 }, { id: 2 }, { id: 3 }]);
  expect(await expectOk(Result.all([].map((id) => user(id))))).toEqual([]);
});

it("stays synchronous when every item is", () => {
  const age = Result.ok(36) as Result<number, NotFound>;
  const all = Result.all([Result.ok("Ada"), age]);
  expectTypeOf(all).toEqualTypeOf<Result<[string, number], NotFound>>();
  expect(expectOk(all)).toEqual(["Ada", 36]);
});

it("takes a mix of results, async results and promises of results", async () => {
  const promised = async (): Promise<Result<boolean, Offline>> => Result.ok(true);
  const all = Result.all([Result.ok(1), user(1), promised()]);
  expectTypeOf(all).toEqualTypeOf<
    AsyncResult<[number, { id: number }, boolean], NotFound | Offline>
  >();
  expect(await expectOk(all)).toEqual([1, { id: 1 }, true]);
});

it("returns the first failure in list order, once everything has settled", async () => {
  const settled: string[] = [];
  const fail = Result.fn("fail")(async function* (ms: number, error: NotFound | Offline) {
    await wait(ms);
    settled.push(error._tag);
    return yield* error;
  });
  await expectError(Result.all([fail(20, NotFound.make()), fail(1, Offline.make())]), "NotFound");
  expect(settled).toEqual(["Offline", "NotFound"]);
});

it("runs items at the same time", async () => {
  let running = 0;
  let most = 0;
  const task = Result.fn("task")(async function* () {
    most = Math.max(most, ++running);
    await wait(5);
    running--;
  });
  await expectOk(Result.all([task(), task(), task()]));
  expect(most).toBe(3);
});

it("rejects when an item throws, as a bug", async () => {
  const bug = new Error("bug");
  const broken = Result.fn("broken")(async function* (): AsyncGenerator<never, number> {
    throw bug;
  });
  await expect(Result.all([user(1), broken()])).rejects.toBe(bug);
});

function checkTypes() {
  // @ts-expect-error takes one array
  Result.all(user(1), orders(true));
  // @ts-expect-error results only
  Result.all([1, user(1)]);
  // @ts-expect-error call the operation
  Result.all([user]);
}
