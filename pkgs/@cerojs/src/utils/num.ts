/**
 * Number functions that JavaScript lacks: strict parsing, decimal rounding as done by hand, and integer amounts
 * such as cents.
 *
 * In JavaScript, `0.1 + 0.2` is `0.30000000000000004`, `Number("")` is 0, and `Math.round(1.005 * 100) / 100` is 1.
 * On an invoice, each of these gives a wrong total. Read an amount with `parseFixed`, calculate in cents, and
 * write the amount with `formatFixed`.
 *
 * A function with a restricted argument, such as a nonzero divisor, checks the argument and returns a `Result`.
 * An invalid argument, or a result that is too large, is a `NumError`. The predicates, `compare`, `clamp`, `sum`,
 * `sumBy`, `average` and `median` return plain values.
 *
 * @example
 * ```ts
 * import { Num } from "cerojs/utils";
 *
 * Num.parseFixed("12.50", 2); // Ok(1250), in cents
 * Num.formatFixed(1250, 2); // Ok("12.50")
 * Num.round(1.005, 2); // Ok(1.01), where Math.round(1.005 * 100) / 100 is 1
 * Num.divide(10, 0); // NumError
 * Num.sumBy([{ cents: 100 }, { cents: 250 }], line => line.cents); // 350
 * ```
 * @module
 */

import * as Decimal from "../_internal/decimal.ts";
import { Result } from "../result.ts";
import { TaggedError } from "../tagged-error.ts";

/** The text is not a number in the expected format, an argument is invalid, or the result is too large. */
export class NumError
  extends /* @__PURE__ */ TaggedError("NumError")<{
    /** The rejected text or number. For a result that is too large, one of the arguments. */
    input: string | number;
    message: string;
  }> {}

const fail = (input: string | number, message: string) => NumError.fail({ input, message });

const refuse = (name: string, value: number, expected: string) =>
  fail(value, `${name} must be ${expected}, got ${value}`);

// `toFixed` has the same limit. Without one, a huge count fails to make the text.
const MAX_DIGITS = 100;
const isCount = (value: number) => isNatural(value) && value <= MAX_DIGITS;
const COUNT = `an integer from 0 to ${MAX_DIGITS}`;

// Adding 0 turns -0 into 0.
const finite = (input: number, value: number): Result<number, NumError> =>
  isFloat(value) ? Result.ok(value + 0) : fail(input, "The result is too large");

// -- predicates ---------------------------------------------------------------------------------------
// They return a boolean and not `value is number`, which would make a number `never` in the `else`.

/** Whether `value` is a safe integer. `1.0` is a safe integer, because JavaScript treats it the same as `1`. */
export const isInt = (value: number): boolean => Number.isSafeInteger(value);

/** Whether `value` is finite, with or without decimals. It is `false` for `NaN`, `Infinity` and `-Infinity`. */
export const isFloat = (value: number): boolean => Number.isFinite(value);

/** Whether `value` is 0. */
export const isZero = (value: number): boolean => value === 0;

/** Whether `value` is finite and not 0. */
export const isNonZero = (value: number): boolean => isFloat(value) && value !== 0;

/** Whether `value` is finite and more than 0. */
export const isPositive = (value: number): boolean => isFloat(value) && value > 0;

/** Whether `value` is finite and less than 0. */
export const isNegative = (value: number): boolean => isFloat(value) && value < 0;

/** Whether `value` is finite and 0 or more. */
export const isNotNegative = (value: number): boolean => isFloat(value) && value >= 0;

/** Whether `value` is a safe integer of 0 or more, such as a count or an index. 0 is natural, as in ISO 80000-2. */
export const isNatural = (value: number): boolean => isInt(value) && value >= 0;

/** Whether `value` is a safe integer divisible by 2. 0 is even. */
export const isEven = (value: number): boolean => isInt(value) && value % 2 === 0;

/** Whether `value` is a safe integer not divisible by 2. `-3` is odd, although `-3 % 2 === 1` is `false`. */
export const isOdd = (value: number): boolean => isInt(value) && value % 2 !== 0;

/** Whether `min <= value <= max`. */
export const isBetween = (value: number, { min, max }: { min: number; max: number }): boolean =>
  value >= min && value <= max;

/**
 * Whether `value` is a multiple of `step`: `isMultipleOf(0.3, 0.1)` is `true`, where `0.3 % 0.1` is not 0.
 * It returns `false` when `step` is 0, or when `value` or `step` is not finite.
 */
export const isMultipleOf = (value: number, step: number): boolean =>
  isFloat(value) && isNonZero(step) && Decimal.modulo(value, Math.abs(step)) === 0;

// Miller-Rabin with these bases has no false primes below 3.8e18, far above the safe integers.
const BASES = [2, 3, 5, 7, 11, 13, 17, 19, 23];

/** Whether `value` is a prime number. Exact for every safe integer, and `false` for any other number. */
export function isPrime(value: number): boolean {
  if (!isInt(value) || value < 2) return false;
  for (const base of BASES) if (value % base === 0) return value === base;
  const n = BigInt(value);
  let odd = n - 1n;
  let twos = 0;
  for (; odd % 2n === 0n; odd /= 2n) twos++;
  return BASES.every((base) => {
    let power = 1n;
    let square = BigInt(base);
    for (let rest = odd; rest > 0n; rest /= 2n) {
      if (rest % 2n === 1n) power = (power * square) % n;
      square = (square * square) % n;
    }
    if (power === 1n) return true;
    for (let i = 0; i < twos; i++) {
      if (power === n - 1n) return true;
      power = (power * power) % n;
    }
    return false;
  });
}

// -- reading ------------------------------------------------------------------------------------------

/**
 * Read a decimal number, with an optional sign and exponent. The whole text must be the number. `""`, `" 1"`,
 * `"12px"`, `"0xff"` and `"Infinity"` fail, although `Number` or `parseFloat` accept some of these texts.
 */
export function parse(text: string): Result<number, NumError> {
  const value = /^[+-]?(?:\d+(?:\.\d*)?|\.\d+)(?:e[+-]?\d+)?$/i.test(text)
    ? Number(text)
    : Number.NaN;
  return isFloat(value) ? Result.ok(value + 0) : fail(text, "Expected a decimal number");
}

/** Read a whole number, with an optional sign. The number must be a safe integer. */
export function parseInteger(text: string): Result<number, NumError> {
  const value = /^[+-]?\d+$/.test(text) ? Number(text) : Number.NaN;
  return isInt(value) ? Result.ok(value + 0) : fail(text, "Expected a whole number");
}

/**
 * Read an amount as an integer in its smallest unit: `"12.5"` with 2 decimals is `1250`. `parseFixed` never uses a
 * floating point fraction, so it does no rounding.
 *
 * The text is an optional sign, digits, and optionally a point with more digits. `".5"`, `"12."`, `"1,50"`,
 * `"1e3"` and text with spaces are a `NumError`. More decimal places than `decimals`, or a result that is not a
 * safe integer, is also a `NumError`.
 */
export function parseFixed(text: string, decimals: number): Result<number, NumError> {
  if (!isCount(decimals)) return refuse("decimals", decimals, COUNT);
  const match = /^([+-]?)(\d+)(?:\.(\d+))?$/.exec(text);
  if (!match) return fail(text, "Expected a decimal amount");
  const [, sign, whole, fraction = ""] = match;
  if (fraction.length > decimals) return fail(text, `Expected at most ${decimals} decimals`);
  const digits = (whole! + fraction).replace(/^0+/, "");
  if (!digits) return Result.ok(0);
  const zeros = decimals - fraction.length;
  const value = digits.length + zeros > 16 ? Number.NaN : Number(sign + digits + "0".repeat(zeros));
  return isInt(value) ? Result.ok(value) : fail(text, "The amount is too large");
}

// -- writing ------------------------------------------------------------------------------------------

/** Write an integer amount with its decimals: `formatFixed(1250, 2)` is `"12.50"`. */
export function formatFixed(amount: number, decimals: number): Result<string, NumError> {
  if (!isInt(amount)) return refuse("amount", amount, "a safe integer");
  if (!isCount(decimals)) return refuse("decimals", decimals, COUNT);
  if (decimals === 0) return Result.ok(String(amount));
  const digits = String(Math.abs(amount)).padStart(decimals + 1, "0");
  return Result.ok(
    `${amount < 0 ? "-" : ""}${digits.slice(0, -decimals)}.${digits.slice(-decimals)}`,
  );
}

/** Write an integer with at least `width` digits: `zeroPad(7, 3)` is `"007"`. A minus sign does not count. */
export function zeroPad(value: number, width: number): Result<string, NumError> {
  if (!isInt(value)) return refuse("value", value, "a safe integer");
  if (!isCount(width)) return refuse("width", width, COUNT);
  return Result.ok((value < 0 ? "-" : "") + String(Math.abs(value)).padStart(width, "0"));
}

// -- rounding -----------------------------------------------------------------------------------------

/** Round to a number of decimals. Exact halves go up: `round(1.005, 2)` is `1.01`, `round(-1.5)` is `-1`. */
export function round(value: number, decimals = 0): Result<number, NumError> {
  if (!isFloat(value)) return refuse("value", value, "finite");
  if (!isCount(decimals)) return refuse("decimals", decimals, COUNT);
  return finite(value, Decimal.round(value, decimals));
}

function toMultiple(
  value: number,
  step: number,
  rounding: Decimal.Rounding,
): Result<number, NumError> {
  if (!isFloat(value)) return refuse("value", value, "finite");
  if (!isPositive(step)) return refuse("step", step, "positive and finite");
  return finite(value, Decimal.toMultiple(value, step, rounding));
}

/** The nearest multiple of `step`, halves up: `roundToMultiple(0.15, 0.1)` is `0.2`. */
export const roundToMultiple = (value: number, step: number): Result<number, NumError> =>
  toMultiple(value, step, "halfCeil");

/** The multiple of `step` at or below: `floorToMultiple(125, 60)` is `120`. */
export const floorToMultiple = (value: number, step: number): Result<number, NumError> =>
  toMultiple(value, step, "floor");

/** The multiple of `step` at or above: `ceilToMultiple(125, 60)` is `180`. */
export const ceilToMultiple = (value: number, step: number): Result<number, NumError> =>
  toMultiple(value, step, "ceil");

// -- dividing -----------------------------------------------------------------------------------------

/** Divide by a number that is not 0. */
export function divide(numerator: number, denominator: number): Result<number, NumError> {
  if (!isFloat(numerator)) return refuse("numerator", numerator, "finite");
  if (!isNonZero(denominator)) return refuse("denominator", denominator, "finite and not 0");
  return finite(numerator, numerator / denominator);
}

/**
 * Divide two integers and round to the nearest integer, halves up: `divideRound(5, 2)` is `3`. The result is exact
 * for any safe integers, but `Math.round(a / b)` can round twice. `denominator` must be positive.
 */
export function divideRound(numerator: number, denominator: number): Result<number, NumError> {
  if (!isInt(numerator)) return refuse("numerator", numerator, "a safe integer");
  if (!isInt(denominator) || !isPositive(denominator))
    return refuse("denominator", denominator, "a positive safe integer");
  return Result.ok(Number(Decimal.divide(BigInt(numerator), BigInt(denominator), "halfCeil")));
}

/** The remainder, never negative: `modulo(-1, 7)` is `6`, where `-1 % 7` is `-1`. Exact for decimals. */
export function modulo(value: number, modulus: number): Result<number, NumError> {
  if (!isFloat(value)) return refuse("value", value, "finite");
  if (!isPositive(modulus)) return refuse("modulus", modulus, "positive and finite");
  return Result.ok(Decimal.modulo(value, modulus));
}

const divisor = (a: number, b: number): number => {
  let [x, y] = [Math.abs(a), Math.abs(b)];
  while (y !== 0) [x, y] = [y, x % y];
  return x;
};

/** The greatest common divisor of two integers, never negative. `gcd(0, 0)` is `0`. */
export function gcd(a: number, b: number): Result<number, NumError> {
  if (!isInt(a)) return refuse("a", a, "a safe integer");
  if (!isInt(b)) return refuse("b", b, "a safe integer");
  return Result.ok(divisor(a, b));
}

/** The least common multiple of two integers, never negative. It is `0` if `a` or `b` is `0`. */
export function lcm(a: number, b: number): Result<number, NumError> {
  if (!isInt(a)) return refuse("a", a, "a safe integer");
  if (!isInt(b)) return refuse("b", b, "a safe integer");
  if (isZero(a) || isZero(b)) return Result.ok(0);
  const value = Math.abs((a / divisor(a, b)) * b);
  return isInt(value) ? Result.ok(value) : fail(a, "The result is too large");
}

// -- powers -------------------------------------------------------------------------------------------

/** The square root of a number that is not negative. */
export function sqrt(value: number): Result<number, NumError> {
  if (!isNotNegative(value)) return refuse("value", value, "finite and not negative");
  return Result.ok(Math.sqrt(value) + 0);
}

/**
 * Raise to a power: `pow(2, 10)` is `1024`. With an integer `value` and an integer `exponent` of 0 or more, a result
 * beyond the safe integers is a `NumError`. `3 ** 40` rounds silently instead. For the rounded number, use `**`.
 */
export function pow(value: number, exponent: number): Result<number, NumError> {
  if (!isFloat(value)) return refuse("value", value, "finite");
  if (!isFloat(exponent)) return refuse("exponent", exponent, "finite");
  if (isZero(value) && isNegative(exponent))
    return refuse("exponent", exponent, "0 or more when the value is 0");
  if (isNegative(value) && !Number.isInteger(exponent))
    return refuse("exponent", exponent, "an integer when the value is negative");
  const power = value ** exponent;
  if (isInt(value) && isNatural(exponent) && !isInt(power))
    return fail(value, "The result is too large");
  return finite(value, power);
}

// -- comparing ----------------------------------------------------------------------------------------

/** A comparison function for `sort`: ascending order, with `NaN` last. */
export function compare(a: number, b: number): -1 | 0 | 1 {
  if (Number.isNaN(a)) return Number.isNaN(b) ? 0 : 1;
  return Number.isNaN(b) || a < b ? -1 : a > b ? 1 : 0;
}

/** The number between `min` and `max` that is nearest to `value`. If `min` is more than `max`, it is `max`. */
export const clamp = (value: number, { min, max }: { min: number; max: number }): number =>
  Math.min(max, Math.max(min, value));

// -- sharing ------------------------------------------------------------------------------------------

/**
 * Split a total in whole units, such as cents, so that the shares add up to `total`. Rounding each share separately
 * can miss the total by some units.
 *
 * The exact share `i` is `exact[i] / divisor`. Each share is first rounded down. The remaining units go one each to
 * the shares with the largest remainders. On a tie, the earlier share gets the unit. The function fails if rounding
 * each share up or down cannot reach `total`.
 *
 * @example
 * ```ts
 * // A tax of 15% on lines of 0.33, 0.33 and 0.34, which is 15 cents in all.
 * Num.largestRemainderShares([33 * 15, 33 * 15, 34 * 15], 100, 15); // Ok([5, 5, 5])
 * // 100 cents between three.
 * Num.largestRemainderShares([100, 100, 100], 3, 100); // Ok([34, 33, 33])
 * // 7 seats in the ratio 5:3:2: each weight times the total, over the sum of the weights.
 * Num.largestRemainderShares([35, 21, 14], 10, 7); // Ok([4, 2, 1])
 * ```
 */
export function largestRemainderShares(
  exact: readonly number[],
  divisor: number,
  total: number,
): Result<number[], NumError> {
  if (!isInt(divisor) || !isPositive(divisor))
    return refuse("divisor", divisor, "a positive safe integer");
  if (!isNatural(total)) return refuse("total", total, "a safe integer of 0 or more");
  const shares: number[] = [];
  const remainders: { index: number; remainder: number }[] = [];
  // Take from the total instead of adding up the shares, which could go past the safe integers.
  let left = total;
  for (const [index, value] of exact.entries()) {
    if (!isNatural(value)) return refuse(`exact[${index}]`, value, "a safe integer of 0 or more");
    const remainder = value % divisor;
    const share = (value - remainder) / divisor;
    if (share > left) return refuse("total", total, "at least the sum of the shares rounded down");
    left -= share;
    shares.push(share);
    if (remainder > 0) remainders.push({ index, remainder });
  }
  if (left > remainders.length)
    return refuse("total", total, "at most the sum of the shares rounded up");
  // The sort is stable, so the first ones win a tie.
  remainders.sort((a, b) => b.remainder - a.remainder);
  for (const { index } of remainders.slice(0, left)) shares[index]!++;
  return Result.ok(shares);
}

// -- totals -------------------------------------------------------------------------------------------

/**
 * Add numbers, as `+` does: a `NaN` input gives `NaN`. An empty input gives `0`. For money, add integer cents,
 * because decimal sums such as `0.1 + 0.2` are not exact.
 */
export const sum = (values: Iterable<number>): number => sumBy(values, (value) => value);

/** Add the number that `valueOf` returns for each item. */
export function sumBy<T>(items: Iterable<T>, valueOf: (item: T) => number): number {
  let total = 0;
  for (const item of items) total += valueOf(item);
  return total;
}

/** The mean, or `undefined` for an empty input. */
export function average(values: Iterable<number>): number | undefined {
  let total = 0;
  let count = 0;
  for (const value of values) {
    total += value;
    count++;
  }
  return count > 0 ? total / count : undefined;
}

/** The median: the middle number, or the mean of the two middle numbers. `undefined` for an empty input. */
export function median(values: Iterable<number>): number | undefined {
  const sorted = Float64Array.from(values).sort();
  if (sorted.length === 0) return undefined;
  // A typed array sorts NaN last.
  if (Number.isNaN(sorted.at(-1))) return Number.NaN;
  const middle = sorted.length >> 1;
  return sorted.length % 2 === 1 ? sorted[middle]! : (sorted[middle - 1]! + sorted[middle]!) / 2;
}
