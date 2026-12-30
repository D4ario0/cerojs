import { check, checkMargin, runs, type Rect } from "../_internal/draw/common.ts";

/** Rows of modules, which are the small squares of the code. `true` is a dark module. */
export type Matrix = readonly (readonly boolean[])[];

/** One of the three large corner squares, 7 modules wide. `x` and `y` locate its top left module. */
export interface Finder {
  readonly corner: "topLeft" | "topRight" | "bottomLeft";
  readonly x: number;
  readonly y: number;
}

/** A QR code as plain data, without a margin. The renderer adds the margin. */
export interface Drawing {
  readonly modules: Matrix;
  readonly finders: readonly Finder[];
}

/**
 * Draws a QR code. Write your own renderer for another output format. `Out` can be any type.
 *
 * @example
 * ```ts
 * const text: Renderer<string> = {
 *   render: ({ modules }) => modules.map(row => row.map(dark => (dark ? "##" : "  ")).join("")).join("\n"),
 * };
 * ```
 */
export interface Renderer<Out> {
  render(drawing: Drawing): Out;
}

export const MARGIN = 4;
export const SCALE = 4;

/** The side of the image and its rectangles, in modules. `layout` omits the modules for which `skip` is true. */
export function layout(
  { modules }: Drawing,
  margin = MARGIN,
  skip: (x: number, y: number) => boolean = () => false,
) {
  checkMargin(margin);
  check(
    modules.length > 0 && modules.every((row) => row.length === modules.length),
    "a square of modules",
  );
  // One rectangle for each run of dark modules keeps the output small.
  const rects = modules.flatMap((row, y) =>
    runs(row.length, (x) => row[x]! && !skip(x, y)).map(([x, length]): Rect => [
      x + margin,
      y + margin,
      length,
      1,
    ]),
  );
  return { side: modules.length + 2 * margin, margin, rects };
}
