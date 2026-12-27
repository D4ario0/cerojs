import { describe, expect, expectTypeOf, it } from "vite-plus/test";
import type { Result } from "cerojs";
import { expectError, expectOk } from "cerojs/testing";
import { Num } from "cerojs/utils";

const max = Number.MAX_SAFE_INTEGER;
const huge = Number.MAX_VALUE;

it("predicates", () => {
  const values = [-1.5, -1, -0, 0, 1, 1.5, max + 1, Number.NaN, Infinity, -Infinity];
  expect(values.filter(Num.isInt)).toEqual([-1, -0, 0, 1]);
  expect(values.filter(Num.isFloat)).toEqual([-1.5, -1, -0, 0, 1, 1.5, max + 1]);
  expect(values.filter(Num.isZero)).toEqual([-0, 0]);
  expect(values.filter(Num.isNonZero)).toEqual([-1.5, -1, 1, 1.5, max + 1]);
  expect(values.filter(Num.isPositive)).toEqual([1, 1.5, max + 1]);
  expect(values.filter(Num.isNegative)).toEqual([-1.5, -1]);
  expect(values.filter(Num.isNotNegative)).toEqual([-0, 0, 1, 1.5, max + 1]);
  expect(values.filter(Num.isNatural)).toEqual([-0, 0, 1]);
  expect(values.filter(Num.isEven)).toEqual([-0, 0]);
  expect(values.filter(Num.isOdd)).toEqual([-1, 1]);
  expect([-4, -3, max - 1, max].map(Num.isOdd)).toEqual([false, true, false, true]);
  const range = { min: -2, max: 1 };
  expect([-3, -2, 0, 1, 2, Number.NaN].filter((value) => Num.isBetween(value, range))).toEqual([
    -2, 0, 1,
  ]);
  for (const [value, step, expected] of [
    [0.3, 0.1, true],
    [3, 2, false],
    [-6, -3, true],
    [1, 0, false],
    [Number.NaN, 1, false],
    [1, Infinity, false],
  ] as const)
    expect(Num.isMultipleOf(value, step), `${value}, ${step}`).toBe(expected);
});

it("isPrime matches a sieve, and is exact up to the largest safe integers", () => {
  const limit = 100_000;
  const composite = new Uint8Array(limit);
  for (let n = 2; n * n < limit; n++)
    if (!composite[n]) for (let m = n * n; m < limit; m += n) composite[m] = 1;
  const wrong: number[] = [];
  for (let n = 2; n < limit; n++) if (Num.isPrime(n) === Boolean(composite[n])) wrong.push(n);
  expect(wrong).toEqual([]);
  // The largest safe prime, then composites: the square of a prime, and numbers that fool fewer bases.
  expect(Num.isPrime(9007199254740881)).toBe(true);
  for (const value of [94906249 ** 2, 3215031751, 3474749660383, 341550071728321, max])
    expect(Num.isPrime(value), String(value)).toBe(false);
  for (const value of [-7, -1, 0, 1, 2.5, max + 1, Number.NaN, Infinity])
    expect(Num.isPrime(value), String(value)).toBe(false);
});

describe("reading", () => {
  it("parse accepts decimals only, and the whole text", () => {
    expectTypeOf(Num.parse("1")).toEqualTypeOf<Result<number, Num.NumError>>();
    for (const [text, value] of [
      ["-.25e+2", -25],
      ["1.", 1],
      ["007", 7],
      ["1E3", 1000],
      ["-0", 0],
    ] as const)
      expect(expectOk(Num.parse(text))).toBe(value);
    for (const text of [
      "",
      " ",
      " 2",
      "2\n",
      "2kg",
      "0xff",
      "Infinity",
      "NaN",
      "1e309",
      "1,5",
      ".",
    ])
      expect(expectError(Num.parse(text), "NumError").input).toBe(text);
  });

  it("parseInteger stays in the safe range", () => {
    expect(expectOk(Num.parseInteger("+001"))).toBe(1);
    expect(expectOk(Num.parseInteger(String(-max)))).toBe(-max);
    for (const text of ["", "1.0", "1e2", String(max + 1)])
      expectError(Num.parseInteger(text), "NumError");
  });

  it("parseFixed scales without rounding", () => {
    for (const [text, value] of [
      ["1.2", 120],
      ["+001.20", 120],
      ["-0.00", 0],
      ["-0.05", -5],
      ["90071992547409.91", max],
    ] as const)
      expect(expectOk(Num.parseFixed(text, 2))).toBe(value);
    for (const text of ["", ".5", " 1", "1.", "1.234", "1e2", "1,20", "90071992547409.92"])
      expect(expectError(Num.parseFixed(text, 2), "NumError").input).toBe(text);
    expect(expectError(Num.parseFixed("1", 100), "NumError").input).toBe("1");
  });
});

describe("writing", () => {
  it("formatFixed round-trips", () => {
    expect([115, -5, 100, 0].map((cents) => expectOk(Num.formatFixed(cents, 2)))).toEqual([
      "1.15",
      "-0.05",
      "1.00",
      "0.00",
    ]);
    expect(expectOk(Num.formatFixed(-42, 0))).toBe("-42");
    for (const amount of [-max, -115, 0, 1, max]) {
      for (const decimals of [0, 2, 6, 20]) {
        const text = expectOk(Num.formatFixed(amount, decimals));
        expect(expectOk(Num.parseFixed(text, decimals))).toBe(amount);
      }
    }
  });

  it("zeroPad counts digits, not the sign", () => {
    expect(
      [Num.zeroPad(7, 3), Num.zeroPad(-7, 3), Num.zeroPad(1234, 2)].map((text) => expectOk(text)),
    ).toEqual(["007", "-007", "1234"]);
  });
});

describe("rounding", () => {
  it("rounds the decimal as written, halves up", () => {
    for (const [value, decimals, expected] of [
      [1.005, 2, 1.01],
      [-1.005, 2, -1],
      [1.5, 0, 2],
      [-1.5, 0, -1],
      [5e-7, 6, 1e-6],
      [1.25, 20, 1.25],
      [1e21, 2, 1e21],
      [huge, 0, huge],
      [-0.4, 0, 0],
    ] as const)
      expect(expectOk(Num.round(value, decimals))).toBe(expected);
  });

  it("finds multiples of decimal steps", () => {
    for (const [round, value, step, expected] of [
      [Num.floorToMultiple, 125, 60, 120],
      [Num.floorToMultiple, -61, 60, -120],
      [Num.floorToMultiple, 0.3, 0.1, 0.3],
      [Num.ceilToMultiple, 125, 60, 180],
      [Num.ceilToMultiple, -11, 5, -10],
      [Num.roundToMultiple, 0.15, 0.1, 0.2],
      [Num.roundToMultiple, -15, 10, -10],
    ] as const)
      expect(expectOk(round(value, step))).toBe(expected);
  });
});

describe("dividing", () => {
  it("divideRound matches exact arithmetic", () => {
    for (const a of [0, 1, 4, 5, 6, -1, -5, -6, max - 1, max, -max]) {
      for (const b of [1, 2, 3, 10, max]) {
        // floor((2a + b) / 2b), in integers
        const [n, d] = [2n * BigInt(a) + BigInt(b), 2n * BigInt(b)];
        const expected = n >= 0n ? n / d : -((-n + d - 1n) / d);
        expect(expectOk(Num.divideRound(a, b)), `${a}/${b}`).toBe(Number(expected) + 0);
      }
    }
  });

  it("quotients, remainders and factors", () => {
    expect(
      [
        Num.divide(10, 4),
        Num.divide(0, -5),
        Num.modulo(-1, 7),
        Num.modulo(7, 7),
        Num.modulo(-0.7, 0.2),
        Num.gcd(-54, 24),
        Num.gcd(0, 0),
        Num.lcm(-6, 8),
        Num.lcm(0, 5),
        Num.lcm(max, max),
      ].map((result) => expectOk(result)),
    ).toEqual([2.5, 0, 6, 0, 0.1, 6, 0, 24, 0, max]);
  });
});

describe("powers", () => {
  it("sqrt and pow", () => {
    expect(
      [
        Num.sqrt(9),
        Num.sqrt(-0),
        Num.pow(2, 0.5),
        Num.pow(2, -1),
        Num.pow(-2, -1),
        Num.pow(0, 0),
        Num.pow(-0, 1),
        Num.pow(1.5, 2),
        Num.pow(10.5, 20),
      ].map((result) => expectOk(result)),
    ).toEqual([3, 0, Math.SQRT2, 0.5, -0.5, 1, 0, 2.25, 10.5 ** 20]);
  });

  it("pow of integers is exact or fails", () => {
    for (let value = -300; value <= 300; value++) {
      for (let exponent = 0; exponent <= 60; exponent++) {
        const exact = BigInt(value) ** BigInt(exponent);
        const result = Num.pow(value, exponent);
        const safe = exact <= BigInt(max) && exact >= -BigInt(max);
        if (result.ok !== safe || (result.ok && BigInt(result.value) !== exact))
          expect.fail(`${value} ** ${exponent}`);
      }
    }
  });
});

describe("largestRemainderShares", () => {
  it("gives what is left to the largest remainders, the first on a tie", () => {
    for (const [exact, divisor, total, shares] of [
      [[35, 21, 14], 10, 7, [4, 2, 1]],
      [[100, 100, 100], 3, 100, [34, 33, 33]],
      [[495, 495, 510], 100, 15, [5, 5, 5]],
      [[1, 9], 10, 1, [0, 1]],
      [[20, 10], 10, 3, [2, 1]],
      [[0, 0], 5, 0, [0, 0]],
      [[], 1, 0, []],
      [[max, max], max, 2, [1, 1]],
    ] as const)
      expect(expectOk(Num.largestRemainderShares(exact, divisor, total))).toEqual(shares);
  });

  it("shares a tax between lines, each less than a cent from its own", () => {
    for (let seed = 1; seed <= 2000; seed++) {
      const lines = Array.from(
        { length: 1 + (seed % 7) },
        (_, i) => 1 + ((seed * 7919 + i * 104_729) % 20_011),
      );
      const exact = lines.map((cents) => cents * 15);
      const total = expectOk(Num.divideRound(Num.sum(exact), 100));
      const shares = expectOk(Num.largestRemainderShares(exact, 100, total));
      expect(Num.sum(shares)).toBe(total);
      expect(shares.every((share, i) => Math.abs(share * 100 - exact[i]!) < 100)).toBe(true);
    }
  });
});

it("refuses arguments that make no sense, and says which", () => {
  for (const [result, input, name] of [
    [Num.parseFixed("1", -1), -1, "decimals"],
    [Num.parseFixed("1", 101), 101, "decimals"],
    [Num.formatFixed(1.5, 2), 1.5, "amount"],
    [Num.formatFixed(Number.NaN, 2), Number.NaN, "amount"],
    [Num.formatFixed(1, 1.5), 1.5, "decimals"],
    [Num.formatFixed(1, 1e9), 1e9, "decimals"],
    [Num.zeroPad(1.2, 3), 1.2, "value"],
    [Num.zeroPad(1, 1e9), 1e9, "width"],
    [Num.round(Number.NaN), Number.NaN, "value"],
    [Num.round(1, -1), -1, "decimals"],
    [Num.roundToMultiple(Infinity, 1), Infinity, "value"],
    [Num.roundToMultiple(1, 0), 0, "step"],
    [Num.floorToMultiple(1, -1), -1, "step"],
    [Num.ceilToMultiple(1, Infinity), Infinity, "step"],
    [Num.divide(Number.NaN, 1), Number.NaN, "numerator"],
    [Num.divide(1, 0), 0, "denominator"],
    [Num.divideRound(0.5, 1), 0.5, "numerator"],
    [Num.divideRound(1, 0), 0, "denominator"],
    [Num.divideRound(1, 1.5), 1.5, "denominator"],
    [Num.modulo(Infinity, 1), Infinity, "value"],
    [Num.modulo(1, 0), 0, "modulus"],
    [Num.gcd(1, 1.5), 1.5, "b"],
    [Num.largestRemainderShares([1], 0, 1), 0, "divisor"],
    [Num.largestRemainderShares([1], 1, -1), -1, "total"],
    [Num.largestRemainderShares([1, 1.5], 1, 9), 1.5, "exact[1]"],
    [Num.largestRemainderShares([max + 1], 1, max), max + 1, "exact[0]"],
    [Num.largestRemainderShares([20], 10, 1), 1, "total"],
    [Num.largestRemainderShares([10, 10], 10, 3), 3, "total"],
    [Num.largestRemainderShares([], 1, 1), 1, "total"],
    [Num.sqrt(-1), -1, "value"],
    [Num.sqrt(Infinity), Infinity, "value"],
    [Num.pow(Number.NaN, 0), Number.NaN, "value"],
    [Num.pow(1, Infinity), Infinity, "exponent"],
    [Num.pow(0, -1), -1, "exponent"],
    [Num.pow(-8, 0.5), 0.5, "exponent"],
    [Num.lcm(1.5, 0), 1.5, "a"],
  ] as const) {
    const error = expectError(result as Result<unknown, Num.NumError>, "NumError");
    expect(error.input).toBe(input);
    expect(error.message).toContain(`${name} must be`);
  }
});

it("fails when the answer is too large", () => {
  for (const result of [
    Num.divide(1e308, 0.1),
    Num.ceilToMultiple(1.7e308, 1e308),
    Num.lcm(max, 2),
    Num.pow(3, 40),
    Num.pow(1.5, 5000),
  ])
    expect(expectError(result, "NumError").message).toBe("The result is too large");
});

it("compares and clamps", () => {
  expect([3, Number.NaN, -1, Infinity, 2].sort(Num.compare)).toEqual([
    -1,
    2,
    3,
    Infinity,
    Number.NaN,
  ]);
  expect(Num.compare(Number.NaN, Number.NaN)).toBe(0);
  expect([-3, 0, 6].map((value) => Num.clamp(value, { min: -2, max: 1 }))).toEqual([-2, 0, 1]);
  expect(Num.clamp(5, { min: 2, max: 1 })).toBe(1);
});

it("totals take any iterable, and an empty one has no average", () => {
  expect([Num.sum([]), Num.sum(new Set([2, -1, 0.5]))]).toEqual([0, 1.5]);
  expect(Num.sumBy([{ n: 2 }, { n: 4 }].values(), (item) => item.n)).toBe(6);
  expect([Num.average([]), Num.average([2, 3, 7])]).toEqual([undefined, 4]);
  const values = [10, 1, 3, 2];
  expect([
    Num.median([]),
    Num.median(values),
    Num.median([10, 9, 1]),
    Num.median([1, Number.NaN]),
  ]).toEqual([undefined, 2.5, 9, Number.NaN]);
  expect(values).toEqual([10, 1, 3, 2]);
});
