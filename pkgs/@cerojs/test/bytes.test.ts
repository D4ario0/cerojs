import { expect, expectTypeOf, it } from "vite-plus/test";
import { Bytes, Utf8 } from "cerojs/encoding";
import { expectError, expectOk } from "cerojs/testing";

const u = (...values: number[]) => Uint8Array.from(values);

it("concat joins into a new array", () => {
  expect(Bytes.concat([])).toEqual(u());
  expect(Bytes.concat([u(1), u(), u(2, 3)])).toEqual(u(1, 2, 3));
  const original = u(1, 2);
  Bytes.concat([original])[0] = 9;
  expect(original).toEqual(u(1, 2));
  expectTypeOf(Bytes.concat([original])).toEqualTypeOf<Uint8Array<ArrayBuffer>>();
});

it("concat takes more pieces than fit in a call's arguments", () => {
  expect(Bytes.concat(Array.from({ length: 300_000 }, () => u(7)))).toHaveLength(300_000);
});

it("both equals agree, and find a difference at any position", () => {
  const cases = [u(), u(0), u(1, 2, 3), u(1, 2, 4), u(255, 255), u(1, 2)];
  for (const a of cases) {
    for (const b of cases) {
      const same = String(a) === String(b);
      expect(Bytes.equals(a, b)).toBe(same);
      expect(Bytes.equalsConstantTime(a, b)).toBe(same);
    }
  }
  const secret = Uint8Array.from({ length: 64 }, (_, i) => i);
  for (let i = 0; i < 64; i++) {
    const other = secret.slice();
    other[i]! ^= 1;
    expect(Bytes.equalsConstantTime(secret, other)).toBe(false);
  }
});

it("compare sorts by unsigned byte, prefixes first", () => {
  expect([u(2), u(255), u(1, 9), u(1), u(), u(0, 255)].sort(Bytes.compare)).toEqual([
    u(),
    u(0, 255),
    u(1),
    u(1, 9),
    u(2),
    u(255),
  ]);
  expect(Bytes.compare(u(1, 2), u(1, 2))).toBe(0);
});

it("startsWith and endsWith", () => {
  expect(Bytes.startsWith(u(1, 2, 3), u(1, 2))).toBe(true);
  expect(Bytes.startsWith(u(1), u())).toBe(true);
  expect(Bytes.startsWith(u(1), u(1, 2))).toBe(false);
  expect(Bytes.endsWith(u(1, 2, 3), u(2, 3))).toBe(true);
  expect(Bytes.endsWith(u(1), u())).toBe(true);
  expect(Bytes.endsWith(u(3), u(2, 3))).toBe(false);
});

it("indexOf handles overlaps, ends, from, empty needles and misses", () => {
  expect(Bytes.indexOf(u(1, 2, 1, 2, 3), u(1, 2, 3))).toBe(2);
  expect(Bytes.indexOf(u(1, 1, 1, 2), u(1, 1, 2))).toBe(1);
  expect(Bytes.indexOf(u(1, 2, 3), u(3))).toBe(2);
  expect(Bytes.indexOf(u(1, 2, 1, 2), u(1, 2), 1)).toBe(2);
  expect(Bytes.indexOf(u(1, 2, 1, 2), u(1, 2), -2)).toBe(2);
  expect(Bytes.indexOf(u(1, 2, 3), u(), 99)).toBe(3);
  for (const needle of [u(4), u(3, 4), u(1, 3)])
    expect(Bytes.indexOf(u(1, 2, 3), needle)).toBeUndefined();
  expect(Bytes.indexOf(u(), u(1))).toBeUndefined();
});

it("indexOf agrees with a string search", () => {
  for (let t = 0; t < 300; t++) {
    const bytes = Uint8Array.from({ length: (t * 7) % 40 }, (_, i) => (i * 31 + t * i) % 3);
    const needle = Uint8Array.from({ length: 1 + (t % 4) }, (_, i) => (i + t) % 3);
    const from = Math.min(t % 5, bytes.length);
    const found = [...bytes].join("").indexOf([...needle].join(""), from);
    expect(Bytes.indexOf(bytes, needle, from), `t=${t}`).toBe(found === -1 ? undefined : found);
  }
});

it("toBigInt keeps full precision", () => {
  expect(Bytes.toBigInt(u())).toBe(0n);
  expect(Bytes.toBigInt(u(0, 1, 2))).toBe(258n);
  expect(Bytes.toBigInt(u(255, 0, 0, 0, 0, 0, 0, 1))).toBe(0xff00000000000001n);
});

it("fromBlob reads bytes, and fails when the host cannot", async () => {
  expect(await expectOk(Bytes.fromBlob(new Blob(["hi"])))).toEqual(u(104, 105));
  expect(await expectOk(Bytes.fromBlob(new Response("hi")))).toEqual(u(104, 105));
  await expectError(
    Bytes.fromBlob(new Blob([u(0xff)])).flatMap((bytes) => Utf8.decode(bytes)),
    "Utf8Error",
  );
  const gone = new DOMException("gone", "NotReadableError");
  const error = await expectError(
    Bytes.fromBlob({ arrayBuffer: () => Promise.reject(gone) }),
    "BlobReadError",
  );
  expect(error.cause).toBe(gone);
});
