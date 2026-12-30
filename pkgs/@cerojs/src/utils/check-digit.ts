/**
 * Compute and verify the check digit at the end of a card, tax or product number, to catch typing errors.
 *
 * A customer swaps two digits of a card number, and the bank refuses the payment. The check digit depends on the
 * other digits, so a form can detect many errors at once. Hand-written code often counts from the left, or gives
 * 10 or 11 instead of 0.
 *
 * | Function | Use |
 * | --- | --- |
 * | `isLuhn` | Verify a card number or IMEI |
 * | `luhn` | Compute the Luhn check digit |
 * | `weighted` | Compute a check digit from the weights and modulus of your standard |
 *
 * Many standards other than Luhn multiply each digit by a weight and add the products. The check digit completes
 * the sum to a multiple of 10 or 11.
 *
 * A valid number was probably typed correctly, but it does not always exist: a number of all zeros is also valid.
 *
 * The functions take numbers as text, because numbers can be long and start with 0. The text must hold only digits.
 * Remove spaces and dashes first with `text.replace(/[ -]/g, "")`.
 *
 * @example
 * ```ts
 * import { CheckDigit } from "cerojs/utils";
 *
 * CheckDigit.isLuhn("4111111111111111"); // true
 * CheckDigit.luhn("411111111111111"); // Ok(1)
 * CheckDigit.weighted("400638133393", { weights: [3, 1], modulus: 10 }); // Ok(1), as in an EAN-13
 * ```
 * @module
 */

import { complement, weightedSum } from "../_internal/check-digit.ts";
import { Result } from "../result.ts";
import { TaggedError } from "../tagged-error.ts";
import { isInt, isNatural } from "./num.ts";

/**
 * The text is not only digits, or `weights` or `modulus` is invalid. The error does not contain the text, because
 * the text can be a card number and logs record errors.
 */
export class CheckDigitError
  extends /* @__PURE__ */ TaggedError("CheckDigitError")<{
    message: string;
  }> {}

const fail = (message: string) => CheckDigitError.fail({ message });

/** The parameters of a weighted check digit, as a standard defines them. */
export interface Weights {
  /** The multipliers for the digits, from the last digit to the first. The weights repeat for longer numbers. */
  readonly weights: readonly number[];
  /** The modulus, 2 or more. Most standards use 10 or 11. */
  readonly modulus: number;
}

/**
 * The check digit for `digits`, from 0 to `modulus - 1`. With a modulus of 11 the result can be 10, which is two
 * digits. Each standard defines this case: ISBN-10 writes `X`, and other standards reject the number.
 *
 * `weighted` fails with `CheckDigitError` when:
 *
 * - `digits` is empty or holds other characters, such as spaces,
 * - `weights` is empty or holds a value that is not an integer of at least 0,
 * - `modulus` is not an integer of at least 2, or
 * - the weighted sum is larger than a safe integer.
 *
 * @example
 * ```ts
 * import { CheckDigit } from "cerojs/utils";
 *
 * CheckDigit.weighted("030640615", { weights: [2, 3, 4, 5, 6, 7, 8, 9, 10], modulus: 11 }); // Ok(2), ISBN-10
 * ```
 */
export function weighted(
  digits: string,
  { weights, modulus }: Weights,
): Result<number, CheckDigitError> {
  if (!/^[0-9]+$/.test(digits)) return fail("Expected digits only");
  if (weights.length === 0 || !weights.every(isNatural))
    return fail("weights must be one or more integers of at least 0");
  if (!isInt(modulus) || modulus < 2) return fail(`modulus must be 2 or more, got ${modulus}`);
  const sum = weightedSum(digits, weights);
  return isInt(sum) ? Result.ok(complement(sum, modulus)) : fail("The weights are too large");
}

/** The Luhn sum, which doubles every second digit. `doubled` sets whether the last digit is doubled. */
function luhnSum(digits: string, doubled: boolean): number {
  let sum = 0;
  for (let i = digits.length - 1; i >= 0; i--) {
    const digit = Number(digits[i]) * (doubled ? 2 : 1);
    sum += digit > 9 ? digit - 9 : digit;
    doubled = !doubled;
  }
  return sum;
}

/** The Luhn check digit for `digits`, from 0 to 9. Text that is not only digits is a `CheckDigitError`. */
export const luhn = (digits: string): Result<number, CheckDigitError> =>
  /^[0-9]+$/.test(digits)
    ? Result.ok(complement(luhnSum(digits, true), 10))
    : fail("Expected digits only");

/**
 * Whether the last digit is the Luhn check digit of the other digits. `isLuhn` detects every single wrong digit. It
 * detects every swap of two adjacent digits except `09` and `90`. It returns `false` for text with fewer than two
 * digits or with other characters.
 */
export const isLuhn = (text: string): boolean =>
  /^[0-9]{2,}$/.test(text) && luhnSum(text, false) % 10 === 0;
