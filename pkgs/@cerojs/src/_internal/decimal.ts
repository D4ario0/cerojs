// Exact decimal arithmetic on numbers as they are written: 0.1 means one tenth, not the nearest binary.

export type Rounding = "floor" | "ceil" | "halfCeil";

/** Integer division. `denominator` is positive. `halfCeil` sends exact halves up. */
export function divide(numerator: bigint, denominator: bigint, rounding: Rounding): bigint {
  const quotient = numerator / denominator;
  const remainder = numerator % denominator;
  if (remainder === 0n) return quotient;
  const floor = remainder < 0n ? quotient - 1n : quotient;
  if (rounding === "floor") return floor;
  if (rounding === "ceil") return floor + 1n;
  return 2n * (numerator - floor * denominator) >= denominator ? floor + 1n : floor;
}

/** `value` as `coefficient * 10 ** power`. */
function decimal(value: number): { coefficient: bigint; power: number } {
  const [mantissa = "", exponent = "0"] = String(value).split("e");
  const [whole, fraction = ""] = mantissa.split(".");
  return { coefficient: BigInt(whole! + fraction), power: Number(exponent) - fraction.length };
}

const pow10 = (exponent: number) => 10n ** BigInt(exponent);

/** Both numbers as integers in units of `10 ** power`. */
function align(a: number, b: number): { x: bigint; y: bigint; power: number } {
  const left = decimal(a);
  const right = decimal(b);
  const power = Math.min(left.power, right.power);
  return {
    x: left.coefficient * pow10(left.power - power),
    y: right.coefficient * pow10(right.power - power),
    power,
  };
}

/** The remainder of `value / modulus` in `[0, modulus)`. `modulus` is positive. */
export function modulo(value: number, modulus: number): number {
  const { x, y, power } = align(value, modulus);
  const remainder = x % y;
  return Number(`${remainder < 0n ? remainder + y : remainder}e${power}`);
}

/** The multiple of `step` next to `value`. `step` is positive. */
export function toMultiple(value: number, step: number, rounding: Rounding): number {
  const { x, y, power } = align(value, step);
  return Number(`${divide(x, y, rounding) * y}e${power}`);
}

/** `value` with at most `decimals` fractional digits. */
export function round(value: number, decimals: number): number {
  const { coefficient, power } = decimal(value);
  if (power >= -decimals) return value;
  return Number(`${divide(coefficient, pow10(-decimals - power), "halfCeil")}e${-decimals}`);
}
