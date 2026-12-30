import { Result } from "../result.ts";
import type { Matrix, Renderer } from "./drawing.ts";
import { InvalidRecovery, QrTooLong } from "./errors.ts";
import { drawSymbol, matGet } from "./encoder/bitmap.ts";
import { detectType, encodeSegments, utf8Length } from "./encoder/segments.ts";
import { MODES, capacity } from "./encoder/tables.ts";

/** The share of a code that can be damaged and still read: about 7% (`L`), 15% (`M`), 25% (`Q`) or 30% (`H`). */
export type Recovery = "L" | "M" | "Q" | "H";

/** The encoding options. */
export interface QrOptions {
  /** The {@link Recovery} level, `"M"` by default. A higher level makes a larger code. */
  readonly recovery?: Recovery;
}

const LEVELS = { L: "low", M: "medium", Q: "quartile", H: "high" } as const;

/** A QR code, for links, payments, tickets and any other text. */
export class Qr {
  /** The encoded text. */
  readonly text: string;
  /** The {@link Recovery} level of the code. */
  readonly recovery: Recovery;
  /** The square of modules, without the margin. `modules[y][x]` is `true` for a dark module. */
  readonly modules: Matrix;

  private constructor(text: string, recovery: Recovery, modules: Matrix) {
    this.text = text;
    this.recovery = recovery;
    this.modules = modules;
  }

  /**
   * Encode text in the smallest code that holds the text. The capacity of the largest code depends on `recovery`:
   *
   * | | Bytes of UTF-8 | Digits, `A` to `Z`, space and `$%*+-./:` | Digits |
   * | --- | --- | --- | --- |
   * | `L` | 2,953 | 4,296 | 7,089 |
   * | `M` | 2,331 | 3,391 | 5,596 |
   * | `Q` | 1,663 | 2,420 | 3,993 |
   * | `H` | 1,273 | 1,852 | 3,057 |
   *
   * Longer text is a `QrTooLong`. A `recovery` other than `L`, `M`, `Q` or `H` is an `InvalidRecovery`.
   *
   * @example
   * ```ts
   * import { Qr, svg } from "cerojs/qr";
   *
   * const image = Qr.encode("https://example.com", { recovery: "H" }).flatMap((qr) => qr.render(svg()));
   * // Result<string, QrTooLong | InvalidRecovery | InvalidDrawing>
   * ```
   */
  static encode(
    text: string,
    { recovery = "M" }: QrOptions = {},
  ): Result<Qr, QrTooLong | InvalidRecovery> {
    if (!Object.hasOwn(LEVELS, recovery)) {
      return InvalidRecovery.fail({
        recovery,
        message: `Expected a recovery of L, M, Q or H, got ${recovery}`,
      });
    }
    const level = LEVELS[recovery];
    const type = detectType(text);
    const mode = MODES[type];
    const length = type === "byte" ? utf8Length(text) : text.length;
    for (let version = 1; version <= 40; version++) {
      // 4 bits for the mode, then the length, whose size depends on the version. Rates are in sixths of a bit.
      const bits = 4 + mode[((version + 7) / 17) | 0]! + Math.ceil((length * mode[4]!) / 6);
      if (bits > capacity(version, level).capacity) continue;
      const codewords = encodeSegments(version, level, type, text);
      if (!codewords) continue;
      const symbol = drawSymbol(version, level, codewords);
      const side = Array.from({ length: symbol.size }, (_, i) => i);
      return Result.ok(
        new Qr(
          text,
          recovery,
          side.map((y) => side.map((x) => matGet(symbol, x, y) === 1)),
        ),
      );
    }
    return QrTooLong.fail({
      message: `The text does not fit in a QR code with recovery ${recovery}`,
    });
  }

  /** Draw the code with a renderer, such as `svg()`. `render` returns the result of the renderer. */
  render<Out>(renderer: Renderer<Out>): Out {
    const far = this.modules.length - 7;
    return renderer.render({
      modules: this.modules,
      finders: [
        { corner: "topLeft", x: 0, y: 0 },
        { corner: "topRight", x: far, y: 0 },
        { corner: "bottomLeft", x: 0, y: far },
      ],
    });
  }
}
