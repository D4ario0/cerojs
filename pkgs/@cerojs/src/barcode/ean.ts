// EAN-13, EAN-8 and UPC-A, from ISO/IEC 15420. UPC-A is an EAN-13 that starts with 0.
import { complement, weightedSum } from "../_internal/check-digit.ts";
import { Result } from "../result.ts";
import { InvalidBarcode, WrongCheckDigit } from "./errors.ts";
import { Linear, type Encoded } from "./linear.ts";

/**
 * Widths of the digits 0 to 9 in number set A. Set C has the same widths with swapped colors, and set B mirrors
 * set C.
 */
const DIGITS = ["3211", "2221", "2122", "1411", "1132", "1231", "1114", "1312", "1213", "3112"];

/** Which digits of the left half of an EAN-13 use set B, by its first digit. Bit 5 is the leftmost. */
const PARITY = [
  0b000000, 0b001011, 0b001101, 0b001110, 0b010011, 0b011001, 0b011100, 0b010101, 0b010110,
  0b011010,
];

/** Weights 3, 1, 3... from the right. */
const checkDigit = (digits: string) => String(complement(weightedSum(digits, [3, 1]), 10));

function encode(
  value: string,
  length: 8 | 12 | 13,
): Result<Encoded, InvalidBarcode | WrongCheckDigit> {
  if (!/^[0-9]+$/.test(value) || (value.length !== length && value.length !== length - 1)) {
    return InvalidBarcode.fail({
      message: `Expected ${length - 1} digits, or ${length} with the check digit`,
    });
  }
  const expected = checkDigit(value.slice(0, length - 1));
  const text = value.slice(0, length - 1) + expected;
  if (value.length === length && value !== text) {
    return WrongCheckDigit.fail({
      expected,
      message: `The last digit of ${value} should be ${expected}`,
    });
  }

  // The first of 13 digits has no bars. It chooses the number sets of the left half.
  const bars = length === 13 ? text.slice(1) : text;
  const parity = length === 13 ? PARITY[Number(text[0])]! : 0;
  const half = bars.length / 2;
  const widths = [1, 1, 1];
  for (let i = 0; i < bars.length; i++) {
    if (i === half) widths.push(1, 1, 1, 1, 1);
    const digit = [...DIGITS[Number(bars[i])]!].map(Number);
    widths.push(...(i < half && (parity >> (half - 1 - i)) & 1 ? digit.reverse() : digit));
  }
  widths.push(1, 1, 1);
  return Result.ok({ widths, text });
}

/** The EAN-13 barcode, for retail products. */
export class Ean13 extends Linear {
  /** Encode 12 digits, or 13 digits with the check digit. A wrong check digit is a `WrongCheckDigit`. */
  static encode(digits: string): Result<Ean13, InvalidBarcode | WrongCheckDigit> {
    return encode(digits, 13).map(
      (encoded) =>
        new Ean13(
          encoded,
          [
            [0, 3],
            [45, 50],
            [92, 95],
          ],
          [
            { text: encoded.text.slice(0, 1), center: -6 },
            { text: encoded.text.slice(1, 7), center: 24 },
            { text: encoded.text.slice(7), center: 71 },
          ],
        ),
    );
  }
}

/** The EAN-8 barcode, the short barcode for small packages. */
export class Ean8 extends Linear {
  /** Encode 7 digits, or 8 digits with the check digit. A wrong check digit is a `WrongCheckDigit`. */
  static encode(digits: string): Result<Ean8, InvalidBarcode | WrongCheckDigit> {
    return encode(digits, 8).map(
      (encoded) =>
        new Ean8(
          encoded,
          [
            [0, 3],
            [31, 36],
            [64, 67],
          ],
          [
            { text: encoded.text.slice(0, 4), center: 17 },
            { text: encoded.text.slice(4), center: 50 },
          ],
        ),
    );
  }
}

/** The UPC-A barcode, for retail products in North America. */
export class UpcA extends Linear {
  /** Encode 11 digits, or 12 digits with the check digit. A wrong check digit is a `WrongCheckDigit`. */
  static encode(digits: string): Result<UpcA, InvalidBarcode | WrongCheckDigit> {
    // The bars of the first and last digits are as long as the guard bars.
    return encode(digits, 12).map(
      (encoded) =>
        new UpcA(
          encoded,
          [
            [0, 10],
            [45, 50],
            [85, 95],
          ],
          [
            { text: encoded.text.slice(0, 1), center: -6 },
            { text: encoded.text.slice(1, 6), center: 27.5 },
            { text: encoded.text.slice(6, 11), center: 67.5 },
            { text: encoded.text.slice(11), center: 101 },
          ],
        ),
    );
  }
}
