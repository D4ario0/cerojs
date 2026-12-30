import { encodeIndexed, type Rgba } from "../../encoding/png.ts";
import { check, checkSides, type Rect } from "./common.ts";

export interface PngBase {
  /** Empty space around the code, in modules: a whole number, 0 or more. Scanners need this space. */
  readonly margin?: number;
  /** Pixels for each module: a whole number, 1 or more. */
  readonly scale?: number;
  /**
   * The color of the dark modules, and of any text: `#rgb`, `#rgba`, `#rrggbb` or `#rrggbbaa`. `#000` (black) by
   * default.
   */
  readonly color?: string;
  /**
   * The color behind the code, in a format that `color` accepts, or `"transparent"`. `#fff` (white) by default.
   * Scanners need contrast with `color`.
   */
  readonly background?: string;
}

function parseColor(color: string): Rgba {
  const [, hex] = /^#([0-9a-f]{3,4}|[0-9a-f]{6}|[0-9a-f]{8})$/i.exec(color) ?? [];
  check(hex !== undefined, `a color such as #rrggbb, got ${color}`);
  const full = (hex.length <= 4 ? hex.replace(/./g, "$&$&") : hex).padEnd(8, "f");
  const part = (at: number) => Number.parseInt(full.slice(at, at + 2), 16);
  return [part(0), part(2), part(4), part(6)];
}

/** Sizes are in modules. `extra` gives more rectangles, in pixels. */
export async function image(
  columns: number,
  rows: number,
  scale: number,
  options: PngBase,
  rects: readonly Rect[],
  extra: () => Iterable<Rect> = () => [],
): Promise<Uint8Array<ArrayBuffer>> {
  check(Number.isInteger(scale) && scale >= 1, `a scale of 1 or more whole pixels, got ${scale}`);
  check(typeof CompressionStream === "function", "a runtime with CompressionStream");
  const color = parseColor(options.color ?? "#000");
  const { background = "#fff" } = options;
  // Transparent, but of the same color: an image that is resized mixes both.
  const behind: Rgba =
    background === "transparent" ? [color[0], color[1], color[2], 0] : parseColor(background);
  const [width, height] = [columns * scale, rows * scale];
  checkSides(width, height);

  const pixels = new Uint8Array(width * height);
  const fill = ([x, y, w, h]: Rect) => {
    for (let row = y; row < y + h; row++) pixels.fill(1, row * width + x, row * width + x + w);
  };
  for (const [x, y, w, h] of rects) fill([x * scale, y * scale, w * scale, h * scale]);
  for (const rect of extra()) fill(rect);
  const png = await encodeIndexed({ width, height, palette: [behind, color], pixels });
  if (!png.ok) throw png.error;
  return png.value;
}
