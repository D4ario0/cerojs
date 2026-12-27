import { expect, it } from "vite-plus/test";
import { expectError, expectOk } from "cerojs/testing";
import { CheckDigit } from "cerojs/utils";

// Test cards of 13 to 19 digits, an IMEI, and a common example.
const valid = [
  "4111111111111111",
  "5555555555554444",
  "378282246310005",
  "4222222222222",
  "6011000990139424",
  "6205500000000000004",
  "490154203237518",
  "79927398713",
  "00",
];

it("luhn accepts known numbers, and computes their last digit", () => {
  for (const text of valid) {
    expect(CheckDigit.isLuhn(text), text).toBe(true);
    expect(expectOk(CheckDigit.luhn(text.slice(0, -1))), text).toBe(Number(text.at(-1)));
  }
});

it("luhn catches every wrong digit", () => {
  for (const text of valid) {
    for (let at = 0; at < text.length; at++) {
      for (const digit of "0123456789") {
        const typed = text.slice(0, at) + digit + text.slice(at + 1);
        expect(CheckDigit.isLuhn(typed), typed).toBe(typed === text);
      }
    }
  }
});

it("luhn catches swapped neighbors, except 09 and 90", () => {
  for (let a = 0; a < 10; a++) {
    for (let b = 0; b < 10; b++) {
      if (a === b) continue;
      const last = expectOk(CheckDigit.luhn(`4${a}${b}7`));
      expect(CheckDigit.isLuhn(`4${b}${a}7${last}`), `${a}${b}`).toBe(a + b === 9 && a * b === 0);
    }
  }
});

it("weighted follows other standards", () => {
  const eleven = { weights: [2, 3, 4, 5, 6, 7], modulus: 11 };
  for (const [digits, options, expected] of [
    // The example in the technical sheet of the SRI, in Ecuador.
    ["41261533", eleven, 6],
    ["0", eleven, 0],
    ["5", eleven, 1],
    ["6", eleven, 10],
    // EAN-13
    ["400638133393", { weights: [3, 1], modulus: 10 }, 1],
    // ISBN-10: 0-306-40615-2 and 0-8044-2957-X
    ["030640615", { weights: [2, 3, 4, 5, 6, 7, 8, 9, 10], modulus: 11 }, 2],
    ["080442957", { weights: [2, 3, 4, 5, 6, 7, 8, 9, 10], modulus: 11 }, 10],
  ] as const)
    expect(expectOk(CheckDigit.weighted(digits, options)), digits).toBe(expected);
});

it("refuses other text, and keeps it out of the error", () => {
  const ean = { weights: [3, 1], modulus: 10 };
  for (const text of ["", "1 8", "41a1", "-18", "18\n", "١٨"]) {
    expect(CheckDigit.isLuhn(text), text).toBe(false);
    expectError(CheckDigit.luhn(text), "CheckDigitError");
    expectError(CheckDigit.weighted(text, ean), "CheckDigitError");
  }
  expect(CheckDigit.isLuhn("0")).toBe(false);
  const error = expectError(CheckDigit.luhn("4111-1111"), "CheckDigitError");
  expect(JSON.stringify(error) + String(error)).not.toContain("4111");
});

it("refuses weights and a modulus that make no sense", () => {
  for (const options of [
    { weights: [], modulus: 10 },
    { weights: [1.5], modulus: 10 },
    { weights: [-1], modulus: 10 },
    { weights: [Number.MAX_SAFE_INTEGER], modulus: 10 },
    { weights: [1], modulus: 0 },
    { weights: [1], modulus: 1 },
    { weights: [1], modulus: Number.NaN },
  ])
    expectError(CheckDigit.weighted("99", options), "CheckDigitError");
});
