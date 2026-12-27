// The arguments were checked by the caller.

/** The sum of the digits times the weights, which start at the last digit and repeat. */
export function weightedSum(digits: string, weights: readonly number[]): number {
  let sum = 0;
  for (let i = 0; i < digits.length; i++)
    sum += Number(digits[digits.length - 1 - i]) * weights[i % weights.length]!;
  return sum;
}

/** What to add to `sum`, which is not negative, to reach a multiple of `modulus`. */
export const complement = (sum: number, modulus: number): number =>
  (modulus - (sum % modulus)) % modulus;
