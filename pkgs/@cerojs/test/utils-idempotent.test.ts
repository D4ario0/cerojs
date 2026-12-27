import { createHash } from "node:crypto";
import { expect, it, vi } from "vite-plus/test";
import { expectError, expectOk } from "cerojs/testing";
import { Idempotent } from "cerojs/utils";

const keyOf = async (seed: unknown) => expectOk(await Idempotent.key(seed));
const sha256Hex = (text: string) => createHash("sha256").update(text).digest("hex");

it("is SHA-256 of the seed's JSON with sorted keys, in hex", async () => {
  const key = await keyOf({ b: 1, a: { d: "x", c: [3, 1] } });
  expect(key).toBe(sha256Hex('{"a":{"c":[3,1],"d":"x"},"b":1}'));
  expect(key).toHaveLength(64);
});

it("ignores field order, at any depth, and keeps array order", async () => {
  expect(await keyOf({ a: 1, b: { x: 1, y: 2 } })).toBe(await keyOf({ b: { y: 2, x: 1 }, a: 1 }));
  expect(await keyOf([1, 2])).not.toBe(await keyOf([2, 1]));
});

it("differs when any value differs", async () => {
  const base = { userId: "u1", path: "/orders", body: { qty: 1 } };
  const keys = await Promise.all([
    keyOf(base),
    keyOf({ ...base, userId: "u2" }),
    keyOf({ ...base, body: { qty: 2 } }),
  ]);
  expect(new Set(keys).size).toBe(3);
});

it("writes a Date as its ISO string, as JSON does", async () => {
  const at = new Date("2024-01-02T03:04:05.000Z");
  expect(await keyOf({ at })).toBe(await keyOf({ at: at.toISOString() }));
});

it("drops undefined fields, as JSON does", async () => {
  expect(await keyOf({ a: 1, b: undefined })).toBe(await keyOf({ a: 1 }));
});

it("takes objects without a prototype, a URL, and the same object twice", async () => {
  const bare = Object.assign(Object.create(null) as object, { a: 1 });
  expect(await keyOf(bare)).toBe(await keyOf({ a: 1 }));
  expect(await keyOf(new URL("https://a.b/"))).toBe(await keyOf("https://a.b/"));
  expect(await keyOf([bare, bare, null])).toBe(sha256Hex('[{"a":1},{"a":1},null]'));
});

it("refuses what JSON would lose, and says where", async () => {
  class Money {
    #cents = 1;
    cents = () => this.#cents;
  }
  for (const value of [
    new Map([["a", 1]]),
    new Set([1]),
    new Uint8Array([1]),
    new FormData(),
    new URLSearchParams("a=1"),
    /a/,
    new Money(),
    Number.NaN,
    Infinity,
    new Date(Number.NaN),
    () => 1,
    Symbol("a"),
  ]) {
    const error = expectError(await Idempotent.key({ body: value }), "IdempotentError");
    expect(error.message).toContain('in "body"');
    expectError(await Idempotent.key(value), "IdempotentError");
  }
  expectError(await Idempotent.key([undefined]), "IdempotentError");
});

it("refuses what has no JSON form", async () => {
  const cycle: Record<string, unknown> = {};
  cycle.self = cycle;
  for (const seed of [cycle, { n: 1n }, undefined])
    expectError(await Idempotent.key(seed), "IdempotentError");
});

it("fails without Web Crypto", async () => {
  vi.stubGlobal("crypto", {});
  const result = await Idempotent.key("a");
  vi.unstubAllGlobals();
  expectError(result, "IdempotentError");
});
