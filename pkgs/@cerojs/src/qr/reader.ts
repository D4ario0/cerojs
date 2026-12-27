import { base64 } from "../_internal/wasm/qr-reader/module.ts";
import { reader, wasm, type Exports } from "../_internal/reader/load.ts";

/** How hard to try. A photo deserves more than a frame of a camera. */
export interface QrReadOptions {
  /**
   * How many times to try. 1 by default, for the frames of a camera, where the next one is another chance.
   * For a photo use `Infinity`, which tries everything it knows and is slower when there is no code.
   */
  readonly effort?: number;
  /** Do not try again after this time. No limit by default. In Workers the clock stands still while code runs, so limit `effort`. */
  readonly timeoutMs?: number;
}

interface QrExports extends Exports {
  /**
   * Bit n of `charsets` says that the runtime knows ECI n. It gives the length of the segments, -1 if there is
   * nothing left to try, or -2 if `retry` may find a code.
   */
  read(charsets: number): number;
  retry(): number;
}

const load = /* @__PURE__ */ wasm<QrExports>(base64);

/** Encodings by their ECI number, from ISO/IEC 18004 7.4.3.2. A code with another is not read. */
const ECI: Readonly<Record<number, string>> = {
  1: "iso-8859-1",
  2: "ibm437",
  3: "iso-8859-1",
  4: "iso-8859-2",
  5: "iso-8859-3",
  6: "iso-8859-4",
  7: "iso-8859-5",
  8: "iso-8859-6",
  9: "iso-8859-7",
  10: "iso-8859-8",
  11: "iso-8859-9",
  13: "iso-8859-11",
  15: "iso-8859-13",
  16: "iso-8859-14",
  17: "iso-8859-15",
  18: "iso-8859-16",
  20: "shift-jis",
  21: "windows-1250",
  22: "windows-1251",
  23: "windows-1252",
  24: "windows-1256",
  25: "utf-16be",
  26: "utf-8",
  28: "big5",
  29: "gbk",
  30: "euc-kr",
};

let charsets:
  | { readonly bits: number; readonly decoders: ReadonlyMap<number, TextDecoder> }
  | undefined;

// `TextDecoder` and not `Utf8`: it has the old encodings, and one wrong byte does not lose the whole text.
function loadCharsets() {
  const decoders = new Map<number, TextDecoder>();
  let bits = 0;
  for (const [number, label] of Object.entries(ECI)) {
    try {
      decoders.set(+number, new TextDecoder(label));
      bits |= 1 << +number;
    } catch {
      // This runtime does not have it, as none has ibm437: such a code is not read.
    }
  }
  return { bits, decoders };
}

/** Each segment is its ECI number, its length in 2 bytes, the low one first, and its bytes. */
function decode(bytes: Uint8Array, decoders: ReadonlyMap<number, TextDecoder>): string {
  let text = "";
  for (let at = 0; at < bytes.length;) {
    const start = at + 3;
    const end = start + bytes[at + 1]! + 256 * bytes[at + 2]!;
    text += decoders.get(bytes[at]!)!.decode(bytes.subarray(start, end));
    at = end;
  }
  return text;
}

/**
 * Reads a QR code, also a light one on a dark background, in any direction. Each module needs 2 pixels or more.
 *
 * @example
 * ```ts
 * const reader = yield* qrReader();
 * reader.read(photo, { effort: Infinity }); // Result<string, CodeNotFound | ImageTooLarge | InvalidImage>
 * ```
 */
export const qrReader = /* @__PURE__ */ reader(
  "qrReader",
  load,
  (module, { effort = 1, timeoutMs = Infinity }: QrReadOptions = {}) => {
    if (!(effort >= 1) || !(timeoutMs >= 0)) {
      throw new TypeError(
        `expected an effort of 1 or more and a timeoutMs of 0 or more, got ${effort} and ${timeoutMs}`,
      );
    }
    const { bits, decoders } = (charsets ??= loadCharsets());
    // The module has no clock, so each try is counted and timed here.
    const start = performance.now();
    let length = module.read(bits);
    for (
      let tries = 1;
      length === -2 && tries < effort && performance.now() - start < timeoutMs;
      tries++
    )
      length = module.retry();
    return length < 0
      ? undefined
      : decode(new Uint8Array(module.memory.buffer, module.output(), length), decoders);
  },
);
