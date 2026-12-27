import { expect, it, onTestFinished } from "vite-plus/test";
import { Base64, Hex } from "cerojs/encoding";
import { expectError, expectOk } from "cerojs/testing";
import * as Codec from "../src/_internal/codec.ts";

type Native = {
  fromBase64?: (s: string, o?: object) => Uint8Array;
  fromHex?: (s: string) => Uint8Array;
};
type NativeBytes = { toBase64?: (o?: object) => string; toHex?: () => string };
const ctor = Uint8Array as unknown as Native;
const native = (bytes: Uint8Array) => bytes as unknown as NativeBytes;

const outcome = (run: () => unknown) => {
  try {
    const value = run();
    return value instanceof Uint8Array ? `ok:${[...value]}` : `ok:${String(value)}`;
  } catch (e) {
    return `err:${(e as Error).constructor.name}`;
  }
};

// Node before 25 has no native methods to compare with.
it.skipIf(typeof ctor.fromBase64 !== "function")("the fallback matches the native methods", () => {
  let seed = 42;
  const int = (n: number) => (
    (seed = (Math.imul(seed, 1103515245) + 12345) >>> 0),
    (seed >>> 8) % n
  );
  const pick = (chars: string, max: number) =>
    Array.from({ length: int(max) }, () => chars[int(chars.length)]).join("");
  // `expect` only on a mismatch: calling it 160,000 times takes most of the time limit.
  const same = (ours: string, theirs: string, input: unknown) => {
    if (ours !== theirs) expect(ours, JSON.stringify(input)).toBe(theirs);
  };
  for (let i = 0; i < 20_000; i++) {
    const text = pick(
      "ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789+/-_= \n\t!é",
      14,
    );
    const hex = pick("0123456789abcdefABCDEFxg ", 8);
    const bytes = Uint8Array.from({ length: int(20) }, () => int(256));
    for (const alphabet of ["base64", "base64url"] as const) {
      for (const lastChunkHandling of ["strict", "loose"] as const) {
        const o = { alphabet, lastChunkHandling };
        same(
          outcome(() => Codec.decodeBase64Fallback(text, o)),
          outcome(() => ctor.fromBase64!(text, o)),
          [text, o],
        );
      }
      for (const omitPadding of [false, true]) {
        const o = { alphabet, omitPadding };
        same(Codec.encodeBase64Fallback(bytes, o), native(bytes).toBase64!(o), [[...bytes], o]);
      }
    }
    same(
      outcome(() => Codec.decodeHexFallback(hex)),
      outcome(() => ctor.fromHex!(hex)),
      hex,
    );
    same(Codec.encodeHexFallback(bytes), native(bytes).toHex!(), [...bytes]);
  }
});

it("works without the native methods", () => {
  for (const [target, name] of [
    [Uint8Array, "fromBase64"],
    [Uint8Array, "fromHex"],
    [Uint8Array.prototype, "toBase64"],
    [Uint8Array.prototype, "toHex"],
  ] as const) {
    const saved = Object.getOwnPropertyDescriptor(target, name);
    if (!saved) continue;
    onTestFinished(() => {
      Object.defineProperty(target, name, saved);
    });
    Reflect.deleteProperty(target, name);
  }
  expect("toHex" in Uint8Array.prototype).toBe(false);
  expect(Base64.encode("hi?>")).toBe("aGk/Pg==");
  expect(expectOk(Base64.decode("AQID"))).toEqual(Uint8Array.of(1, 2, 3));
  expectError(Base64.decode("aGk/Pg"), "Base64Error");
  expect(Base64.encodeUrl("hi?>")).toBe("aGk_Pg");
  expect(expectOk(Base64.decodeUrl("AQ"))).toEqual(Uint8Array.of(1));
  expect(Hex.encode("hi")).toBe("6869");
  expectError(Hex.decode("abc"), "HexError");
});
