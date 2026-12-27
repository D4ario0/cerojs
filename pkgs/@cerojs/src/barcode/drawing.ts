import { check, checkMargin, printable, runs, type Rect } from "../_internal/draw/common.ts";

/** From one module up to another, which is not included. */
export type Range = readonly [start: number, end: number];

/** Text centered at `center`, in modules from the left of the code. */
export interface TextSpan {
  readonly text: string;
  readonly center: number;
}

/** A barcode as plain data. It has no margin: the renderer adds it. */
export interface Drawing {
  /** From left to right: `true` is dark. */
  readonly modules: readonly boolean[];
  /** The bars of EAN and UPC that are longer than the others. */
  readonly guards: readonly Range[];
  /** What to print under the bars. */
  readonly text: readonly TextSpan[];
}

/** Draws a barcode. Write your own for another output: `Out` can be anything. */
export interface Renderer<Out> {
  render(drawing: Drawing): Out;
}

/** What {@link svg} and {@link png} share. */
export interface ImageOptions {
  /** In modules. 50 by default. */
  readonly barHeight?: number;
  /** Whether to print the text under the bars. `true` by default. */
  readonly showText?: boolean;
}

export const MARGIN = 11; // What an EAN-13 needs on its left.
export const SCALE = 2;

// In modules. The font of the PNG has 5x7 pixels, one for each module, and 6 from one letter to the next. An
// SVG font of size 10 is about the same: a monospace letter takes 0.6 of its size, and a digit is 0.7 tall.
export const GLYPH_WIDTH = 5;
export const GLYPH_HEIGHT = 7;
export const ADVANCE = 6;
const TEXT_GAP = 2;
const GUARD_DROP = 5;

export function checkBars({ modules }: Drawing, margin: number, height: number) {
  checkMargin(margin);
  check(modules.length > 0, "a code with modules");
  check(
    Number.isInteger(height) && height >= 1,
    `a barHeight of 1 or more whole modules, got ${height}`,
  );
}

export const textWidth = (text: string) => [...text].length * ADVANCE - (ADVANCE - GLYPH_WIDTH);

/** Place the bars and the text in the image, in modules. */
export function layout(
  drawing: Drawing,
  { margin = MARGIN, barHeight = 50, showText = true }: ImageOptions & { readonly margin?: number },
) {
  checkBars(drawing, margin, barHeight);
  const { modules, guards } = drawing;
  const spans = showText ? drawing.text.filter((span) => span.text !== "") : [];
  const drop = spans.length > 0 && guards.length > 0 ? GUARD_DROP : 0;
  const isGuard = (x: number) => drop > 0 && guards.some(([start, end]) => x >= start && x < end);

  // The text can be wider than the bars.
  let left = -margin;
  let right = modules.length + margin;
  const placed = spans.map((span) => {
    const text = printable(span.text);
    const width = textWidth(text);
    const start = span.center - width / 2;
    left = Math.min(left, Math.floor(start));
    right = Math.max(right, Math.ceil(start + width));
    return { text, start };
  });
  const top = barHeight + TEXT_GAP;
  const bottom = spans.length > 0 ? Math.max(barHeight + drop, top + GLYPH_HEIGHT) : barHeight;
  return {
    width: right - left,
    height: bottom + 2 * margin,
    rects: runs(modules.length, (x) => modules[x]!, isGuard).map(([x, length]): Rect => [
      x - left,
      margin,
      length,
      barHeight + (isGuard(x) ? drop : 0),
    ]),
    text: placed.map(({ text, start }) => ({ text, left: start - left, top: top + margin })),
  };
}
