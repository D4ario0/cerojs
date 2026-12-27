/**
 * What JavaScript numbers lack: strict parsing, decimal rounding that gives the result you would write by
 * hand, and amounts kept as integers, such as cents.
 *
 * In JavaScript `0.1 + 0.2` is `0.30000000000000004`, an empty field is the number 0, and 1.005 rounds to 1.
 * On an invoice, each of those is a wrong total. Read the amount with `parseFixed`, work in cents, and write
 * it with `formatFixed`.
 *
 * A function that needs a certain number, such as a divisor that is not 0, checks it and returns a `Result`
 * with a `NumError`. It also fails when the answer is too large. The functions that have an answer for every
 * number return it as it is: the predicates, `compare`, `clamp` and the totals.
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

/** The text is not a number in the expected format, an argument makes no sense, or the answer is too large. */
export class NumError
  extends /* @__PURE__ */ TaggedError("NumError")<{
    /** The text or the number that was refused. */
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

/** Whether it is a whole number that is exact, a safe integer. `1.0` is one, as it is the same number as `1`. */
export const isInt = (value: number): boolean => Number.isSafeInteger(value);

/** Whether it is finite, with decimals or without. `NaN` and `Infinity` are not, here and in the ones below. */
export const isFloat = (value: number): boolean => Number.isFinite(value);

/** Whether it is 0. */
export const isZero = (value: number): boolean => value === 0;

/** Whether it is finite and not 0. */
export const isNonZero = (value: number): boolean => isFloat(value) && value !== 0;

/** Whether it is finite and more than 0. */
export const isPositive = (value: number): boolean => isFloat(value) && value > 0;

/** Whether it is finite and less than 0. */
export const isNegative = (value: number): boolean => isFloat(value) && value < 0;

/** Whether it is finite and 0 or more. */
export const isNotNegative = (value: number): boolean => isFloat(value) && value >= 0;

/** Whether it is a safe integer of 0 or more, as a count or an index is. 0 is natural here, as in ISO 80000-2. */
export const isNatural = (value: number): boolean => isInt(value) && value >= 0;

/** Whether it is a safe integer that 2 divides. 0 is even. */
export const isEven = (value: number): boolean => isInt(value) && value % 2 === 0;

/** Whether it is a safe integer that 2 does not divide. `-3` is odd, where `-3 % 2 === 1` is `false`. */
export const isOdd = (value: number): boolean => isInt(value) && value % 2 !== 0;

/** Whether `min <= value <= max`. */
export const isBetween = (value: number, { min, max }: { min: number; max: number }): boolean =>
  value >= min && value <= max;

/**
 * Whether `value` is a multiple of `step`: `isMultipleOf(0.3, 0.1)` is `true`, where `0.3 % 0.1` is not 0.
 * With a step of 0, or a number that is not finite, it is `false`.
 */
export const isMultipleOf = (value: number, step: number): boolean =>
  isFloat(value) && isNonZero(step) && Decimal.modulo(value, Math.abs(step)) === 0;

// Miller-Rabin with these bases has no false primes below 3.8e18, far above the safe integers.
const BASES = [2, 3, 5, 7, 11, 13, 17, 19, 23];

/** Whether it is a prime number. Exact for every safe integer, and `false` for any other number. */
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
 * Read a decimal number, with an optional sign and exponent. The whole text has to be the number:
 * `""`, `" 1"`, `"12px"`, `"0xff"` and `"Infinity"` fail, where `Number` or `parseFloat` accept some.
 */
export function parse(text: string): Result<number, NumError> {
  const value = /^[+-]?(?:\d+(?:\.\d*)?|\.\d+)(?:e[+-]?\d+)?$/i.test(text)
    ? Number(text)
    : Number.NaN;
  return isFloat(value) ? Result.ok(value + 0) : fail(text, "Expected a decimal number");
}

/** Read a whole number, with an optional sign. It has to fit in a safe integer. */
export function parseInteger(text: string): Result<number, NumError> {
  const value = /^[+-]?\d+$/.test(text) ? Number(text) : Number.NaN;
  return isInt(value) ? Result.ok(value + 0) : fail(text, "Expected a whole number");
}

/**
 * Read an amount as an integer in its smallest unit: `"12.5"` with 2 decimals is `1250`. It never goes
 * through a fraction, so nothing is rounded. More digits than `decimals` fail.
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

/** Write an integer with at least `width` digits: `zeroPad(7, 3)` is `"007"`. The sign is extra. */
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
 * Divide two integers and round to the nearest one, halves up: `divideRound(5, 2)` is `3`. Exact for any
 * safe integers, where `Math.round(a / b)` can round twice. `denominator` is positive.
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

/** The least common multiple of two integers, never negative. It is `0` if either number is. */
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
 * Raise to a power: `pow(2, 10)` is `1024`. With two integers the answer is exact, and fails past the safe
 * integers, where `3 ** 40` is rounded without a word. For the rounded number use `**`.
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

/** Ascending order, for `sort`, with `NaN` last. */
export function compare(a: number, b: number): -1 | 0 | 1 {
  if (Number.isNaN(a)) return Number.isNaN(b) ? 0 : 1;
  return Number.isNaN(b) || a < b ? -1 : a > b ? 1 : 0;
}

/** The nearest number between `min` and `max`. If they are the wrong way round, it is `max`. */
export const clamp = (value: number, { min, max }: { min: number; max: number }): number =>
  Math.min(max, Math.max(min, value));

// -- sharing ------------------------------------------------------------------------------------------

/**
 * Share a total in whole units, such as cents, so that the shares add up to it. Rounding each one on its own can
 * miss the total by some cents.
 *
 * The exact share of each is `exact[i] / divisor`. Everyone gets it rounded down, and the units that are left go
 * to the largest remainders, the first ones on a tie. It fails if `total` cannot be reached by rounding each
 * share up or down.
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
 * Add numbers, as `+` does: a `NaN` gives `NaN`. No numbers add up to `0`. For money, add cents: decimals such
 * as `0.1 + 0.2` are not exact.
 */
export const sum = (values: Iterable<number>): number => sumBy(values, (value) => value);

/** Add one number from each item. */
export function sumBy<T>(items: Iterable<T>, valueOf: (item: T) => number): number {
  let total = 0;
  for (const item of items) total += valueOf(item);
  return total;
}

/** The mean, or `undefined` without numbers. */
export function average(values: Iterable<number>): number | undefined {
  let total = 0;
  let count = 0;
  for (const value of values) {
    total += value;
    count++;
  }
  return count > 0 ? total / count : undefined;
}

/** The middle number, or the mean of the two in the middle. `undefined` without numbers. */
export function median(values: Iterable<number>): number | undefined {
  const sorted = Float64Array.from(values).sort();
  if (sorted.length === 0) return undefined;
  // A typed array sorts NaN last.
  if (Number.isNaN(sorted.at(-1))) return Number.NaN;
  const middle = sorted.length >> 1;
  return sorted.length % 2 === 1 ? sorted[middle]! : (sorted[middle - 1]! + sorted[middle]!) / 2;
}
