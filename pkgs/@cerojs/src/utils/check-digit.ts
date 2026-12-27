/**
 * The digit at the end of a card, tax or product number, to catch one that was typed wrong.
 *
 * A customer swaps two digits of a card, and you find out when the bank refuses the payment. The last digit is
 * computed from the others, so a form can tell at once. Written by hand, the usual mistakes are to count from
 * the left, and to get 10 or 11 where it should be 0.
 *
 * `luhn` is for cards and IMEIs. Most of the others multiply each digit by a weight, add them, and take what is
 * missing to a multiple of 10 or 11: `weighted` does that with the weights of your standard.
 *
 * A valid number was probably typed right. It does not mean that it exists: all zeros is valid too.
 *
 * Numbers are text, because they can be long and start with 0. Only digits are accepted, so take out spaces and
 * dashes first, with `text.replace(/[ -]/g, "")`.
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
 * The text is not only digits, or the weights or the modulus make no sense. The text is not in the error: it can
 * be a card number, and errors end up in logs.
 */
export class CheckDigitError
  extends /* @__PURE__ */ TaggedError("CheckDigitError")<{
    message: string;
  }> {}

const fail = (message: string) => CheckDigitError.fail({ message });

/** How a standard computes its check digit. */
export interface Weights {
  /** What each digit is multiplied by, from the last one to the first. They repeat when there are more digits. */
  readonly weights: readonly number[];
  /** 10 or 11 in most standards. */
  readonly modulus: number;
}

/**
 * The check digit for these digits, from 0 to `modulus - 1`. With a modulus of 11 it can be 10, which is not one
 * digit, and each standard says what to do: ISBN-10 writes `X`, and others do not use the number.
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

/** The Luhn sum. Every second digit is doubled, and `doubled` is whether the last one is. */
function luhnSum(digits: string, doubled: boolean): number {
  let sum = 0;
  for (let i = digits.length - 1; i >= 0; i--) {
    const digit = Number(digits[i]) * (doubled ? 2 : 1);
    sum += digit > 9 ? digit - 9 : digit;
    doubled = !doubled;
  }
  return sum;
}

/** The Luhn check digit for these digits, from 0 to 9. */
export const luhn = (digits: string): Result<number, CheckDigitError> =>
  /^[0-9]+$/.test(digits)
    ? Result.ok(complement(luhnSum(digits, true), 10))
    : fail("Expected digits only");

/**
 * Whether the last digit is the Luhn one for the others. It catches every single wrong digit, and swaps of two
 * neighbors except `09` for `90`. `false` for fewer than two digits, or other text.
 */
export const isLuhn = (text: string): boolean =>
  /^[0-9]{2,}$/.test(text) && luhnSum(text, false) % 10 === 0;
