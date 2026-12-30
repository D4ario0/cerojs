// Code 128, from ISO/IEC 15417.
import { Result } from "../result.ts";
import { InvalidBarcode } from "./errors.ts";
import { Linear, type Encoded } from "./linear.ts";

/** Element widths of symbol values 0 to 105, six digits each. */
const SYMBOLS =
  "212222222122222221121223121322131222122213122312132212221213221312231212112232122132122231113222123122123221" +
  "223211221132221231213212223112312131311222321122321221312212322112322211212123212321232121111323131123131321" +
  "112313132113132311211313231113231311112133112331132131113123113321133121313121211331231131213113213311213131" +
  "311123311321331121312113312311332111314111221411431111111224111422121124121421141122141221112214112412122114" +
  "122411142112142211241211221114413111241112134111111242121142121241114212124112124211411212421112421211212141" +
  "214121412121111143111341131141114113114311411113411311113141114131311141411131211412211214211232";
const STOP = [2, 3, 3, 1, 1, 1, 2];

const SETS = ["A", "B", "C"] as const;
type Set = (typeof SETS)[number];

/** The symbol value that switches to each set. Inside that set, the same value has another function. */
const LATCH: Record<Set, number> = { A: 101, B: 100, C: 99 };
/** In set A or B: read one symbol from the other set of the two. */
const SHIFT = 98;
const START: Record<Set, number> = { A: 103, B: 104, C: 105 };

/** The symbol value of an ASCII code in set A or B, if the set has it. */
const single = (set: Set, code: number): number | undefined => {
  if (set === "A" && code < 96) return code < 32 ? code + 64 : code - 32;
  if (set === "B" && code >= 32) return code - 32;
  return undefined;
};

/** One way to continue from a position: the symbols to write, the characters covered, and the next set. */
interface Step {
  readonly symbols: readonly number[];
  readonly length: number;
  readonly set: Set;
  /** Symbols from here to the end, this step included. */
  readonly cost: number;
}

/** Encode ASCII text in the fewest symbols. */
function encode(value: string): Result<Encoded, InvalidBarcode> {
  if (!/^[\x00-\x7f]+$/.test(value)) {
    return InvalidBarcode.fail({
      message: value === "" ? "The text is empty" : "Only ASCII characters fit in a Code 128",
    });
  }

  // Walk backwards, keeping the cheapest way to encode the rest of the text from each set.
  const steps: Record<Set, Step>[] = new Array(value.length);
  const costAt = (i: number, set: Set) => steps[i]?.[set].cost ?? 0;
  for (let i = value.length - 1; i >= 0; i--) {
    const code = value.charCodeAt(i);
    const pair = /^[0-9]{2}$/.test(value.slice(i, i + 2))
      ? Number(value.slice(i, i + 2))
      : undefined;
    const step = (symbols: number[], length: number, set: Set): Step => ({
      symbols,
      length,
      set,
      cost: symbols.length + costAt(i + length, set),
    });
    const cheapest = (candidates: (Step | undefined)[]) =>
      candidates.reduce(
        (best, next) => (next && (!best || next.cost < best.cost) ? next : best),
        undefined,
      );

    // Without changing set first. Every ASCII character is in A or B, so one of those two exists.
    const letters = (set: "A" | "B"): Step => {
      const other = set === "A" ? "B" : "A";
      const own = single(set, code);
      return own !== undefined ? step([own], 1, set) : step([SHIFT, single(other, code)!], 1, set);
    };
    const within: Record<Set, Step | undefined> = {
      A: letters("A"),
      B: letters("B"),
      C: pair === undefined ? undefined : step([pair], 2, "C"),
    };
    const from = (set: Set): Step =>
      cheapest([
        within[set],
        ...SETS.map((to) => {
          const next = within[to];
          return to === set || !next
            ? undefined
            : { ...next, symbols: [LATCH[to], ...next.symbols], cost: next.cost + 1 };
        }),
      ])!;
    steps[i] = { A: from("A"), B: from("B"), C: from("C") };
  }

  // B first, so that on equal cost the code starts in B, the most common set.
  let set = (["B", "A", "C"] as const).reduce((best, next) =>
    costAt(0, next) < costAt(0, best) ? next : best,
  );
  const symbols = [START[set]];
  for (let i = 0; i < value.length;) {
    const step = steps[i]![set];
    symbols.push(...step.symbols);
    set = step.set;
    i += step.length;
  }
  const check = symbols.reduce((sum, symbol, i) => sum + symbol * Math.max(i, 1), 0) % 103;
  const widths = [...symbols, check].flatMap((symbol) =>
    [...SYMBOLS.slice(symbol * 6, symbol * 6 + 6)].map(Number),
  );
  return Result.ok({ widths: [...widths, ...STOP], text: value });
}

/**
 * A Code 128 barcode for any ASCII text, such as serial numbers, tickets and shipping labels. It uses the fewest
 * symbols for the text. `Code128` cannot encode GS1-128.
 */
export class Code128 extends Linear {
  /**
   * Encode ASCII text, control characters included. Empty text, or text with other characters such as `é`, is an
   * `InvalidBarcode`.
   */
  static encode(text: string): Result<Code128, InvalidBarcode> {
    return encode(text).map((encoded) => {
      const modules = encoded.widths.reduce((sum, width) => sum + width, 0);
      return new Code128(encoded, [], [{ text, center: modules / 2 }]);
    });
  }
}
