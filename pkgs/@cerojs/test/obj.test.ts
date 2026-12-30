import { expect, expectTypeOf, it } from "vite-plus/test";
import { Obj } from "cerojs/utils";

const user = { id: 1, name: "Ada", password: "x" };

it("pick copies only the keys asked for, typed", () => {
  const picked = Obj.pick(user, ["id", "name"]);
  expectTypeOf(picked).toEqualTypeOf<{ id: number; name: string }>();
  expect(picked).toEqual({ id: 1, name: "Ada" });
  expect(Obj.pick(user, [])).toEqual({});
});

it("pick skips inherited and missing keys", () => {
  const child = Object.create({ inherited: 1 }) as { own?: number; inherited?: number };
  child.own = 2;
  expect(Obj.pick(child, ["own", "inherited"])).toEqual({ own: 2 });
});

it("omit drops the keys and leaves the input alone", () => {
  const rest = Obj.omit(user, ["password"]);
  expectTypeOf(rest).toEqualTypeOf<{ id: number; name: string }>();
  expect(rest).toEqual({ id: 1, name: "Ada" });
  expect(user.password).toBe("x");
});

it("equals compares content, not references", () => {
  expect(Obj.equals({ tags: ["a"], at: new Date(0) }, { tags: ["a"], at: new Date(0) })).toBe(true);
  expect(Obj.equals({ a: 1 }, { a: 2 })).toBe(false);
  expect(Obj.equals({ a: 1 }, { a: 1, b: undefined })).toBe(false);
  expect(Obj.equals([1, 2], [1, 2, 3])).toBe(false);
  expect(Obj.equals(Number.NaN, Number.NaN)).toBe(true);
  expect(Obj.equals(0, -0)).toBe(true);
  expect(Obj.equals(null, undefined)).toBe(false);
});

it("equals compares maps, sets, regexps, errors and bytes inside", () => {
  expect(Obj.equals(new Map([["k", [1]]]), new Map([["k", [1]]]))).toBe(true);
  expect(Obj.equals(new Map([["k", 1]]), new Map([["k", 2]]))).toBe(false);
  expect(Obj.equals(new Set([1, 2]), new Set([2, 1]))).toBe(true);
  expect(Obj.equals(/a/g, /a/i)).toBe(false);
  expect(Obj.equals(new TypeError("x"), new TypeError("y"))).toBe(false);
  expect(Obj.equals(new Uint8Array([1, 2]), new Uint8Array([1, 2]))).toBe(true);
  expect(Obj.equals(new Uint8Array([1, 2]), new Uint8Array([1, 3]))).toBe(false);
});

it("equals refuses different classes and survives cycles", () => {
  class Point {
    constructor(public x: number) {}
  }
  expect(Obj.equals(new Point(1), { x: 1 })).toBe(false);
  const a: { self?: unknown; n: number } = { n: 1 };
  a.self = a;
  const b: { self?: unknown; n: number } = { n: 1 };
  b.self = b;
  expect(Obj.equals(a, b)).toBe(true);
});

it("compact drops null and undefined, keeps falsy values, typed", () => {
  const input: { a: number; b: string | null; c?: string; d: null } = { a: 0, b: null, d: null };
  const out = Obj.compact(input);
  expectTypeOf(out).toEqualTypeOf<{ a: number } & { b?: string; c?: string }>();
  expect(out).toEqual({ a: 0 });
  expect(Obj.compact({ a: false, b: "", c: Number.NaN, d: undefined })).toEqual({
    a: false,
    b: "",
    c: Number.NaN,
  });
});

it("equals does not confuse objects that hide their content", () => {
  expect(Obj.equals(new URL("https://a.dev"), new URL("https://b.dev"))).toBe(false);
  expect(Obj.equals(new URL("https://a.dev"), new URL("https://a.dev"))).toBe(true);
  expect(Obj.equals(new Blob(["a"]), new Blob(["b"]))).toBe(false);
  class Empty {}
  expect(Obj.equals(new Empty(), new Empty())).toBe(true);
});
