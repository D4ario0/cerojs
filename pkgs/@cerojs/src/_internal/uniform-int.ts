/**
 * An integer from `low` to `high`, both included, out of random 32-bit numbers. What falls in the last,
 * incomplete round of the range is drawn again, or the lower values would come out more often.
 */
export function uniformInt(word: () => number, low: number, high: number): number {
  const size = 2 ** 32;
  const width = high - low + 1;
  if (width <= size) {
    const limit = size - (size % width);
    let n = word();
    while (n >= limit) n = word();
    return low + (n % width);
  }
  // All the safe integers, negative ones too, take 54 bits.
  const span = BigInt(high) - BigInt(low) + 1n;
  const limit = (1n << 54n) - ((1n << 54n) % span);
  let n: bigint;
  do {
    n = (BigInt(word() >>> 10) << 32n) | BigInt(word());
  } while (n >= limit);
  return Number(BigInt(low) + (n % span));
}
