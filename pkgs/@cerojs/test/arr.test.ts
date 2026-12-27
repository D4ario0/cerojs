import { expect, expectTypeOf, it } from "vite-plus/test";
import { expectError, expectOk } from "cerojs/testing";
import { Arr } from "cerojs/utils";

it("zip ends with the shorter list", () => {
  const pairs = Arr.zip(["Ada", "Bob"], [10, 20, 30]);
  expectTypeOf(pairs).toEqualTypeOf<[string, number][]>();
  expect(pairs).toEqual([
    ["Ada", 10],
    ["Bob", 20],
  ]);
  expect(Arr.zip([], [1])).toEqual([]);
});

it("chunks cover every item", () => {
  expect(expectOk(Arr.chunks([1, 2, 3, 4, 5], 2))).toEqual([[1, 2], [3, 4], [5]]);
  expect(expectOk(Arr.chunks([], 2))).toEqual([]);
  for (const size of [0, -1, 1.5, Number.NaN])
    expect(expectError(Arr.chunks([1], size), "InvalidSize").size).toBe(size);
});

it("uniqueBy keeps the first of each key", () => {
  const users = [
    { id: 1, n: "a" },
    { id: 2, n: "b" },
    { id: 1, n: "c" },
  ];
  expect(Arr.uniqueBy(users, (user) => user.id)).toEqual([
    { id: 1, n: "a" },
    { id: 2, n: "b" },
  ]);
});

it("partition splits in two, and narrows with a type guard", () => {
  expect(Arr.partition([1, 2, 3, 4], (n) => n % 2 === 0)).toEqual([
    [2, 4],
    [1, 3],
  ]);
  const [texts, numbers] = Arr.partition(
    [1, "a", 2] as (string | number)[],
    (item) => typeof item === "string",
  );
  expectTypeOf(texts).toEqualTypeOf<string[]>();
  expectTypeOf(numbers).toEqualTypeOf<number[]>();
  expect([texts, numbers]).toEqual([["a"], [1, 2]]);
});
