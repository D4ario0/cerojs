import { TaggedError } from "../../tagged-error.ts";

/** What the images of a QR code and of a barcode are made of: dark rectangles, in modules. */
export type Rect = readonly [x: number, y: number, width: number, height: number];

/**
 * The code cannot be drawn with these options. They often come from a form or a URL, and whether a PNG gets too
 * large depends on the text as well.
 */
export class InvalidDrawing
  extends /* @__PURE__ */ TaggedError("InvalidDrawing")<{ message: string; cause?: unknown }> {}

/** An `InvalidDrawing` as it is, and anything else as the cause of one. */
export const asInvalidDrawing = (cause: unknown): InvalidDrawing =>
  InvalidDrawing.is(cause)
    ? cause
    : InvalidDrawing.make({
        message: `Could not draw the code: ${cause instanceof Error ? cause.message : String(cause)}`,
        cause,
      });

/** For use inside `Result.try(..., asInvalidDrawing)`. */
export function check(ok: boolean, expected: string): asserts ok {
  if (!ok) throw InvalidDrawing.make({ message: `Could not draw the code: expected ${expected}` });
}

export const checkMargin = (margin: number) =>
  check(
    Number.isInteger(margin) && margin >= 0,
    `a margin of 0 or more whole modules, got ${margin}`,
  );

/** A PNG with larger sides would take more than 256 MB. */
const MAX_SIDE = 16_384;

export const checkSides = (width: number, height: number) =>
  check(
    width <= MAX_SIDE && height <= MAX_SIDE,
    `sides of up to ${MAX_SIDE}, got ${width}x${height}`,
  );

/** Control characters and what XML cannot hold become spaces. */
export const printable = (text: string) =>
  text.toWellFormed().replace(/[\u0000-\u001f\u007f\ufffe\uffff]/g, " ");

/** Where each run of `true` starts, and its length. `key` ends a run where it changes. */
export function runs(
  length: number,
  isDark: (at: number) => boolean,
  key: (at: number) => unknown = () => 0,
): [start: number, length: number][] {
  const found: [number, number][] = [];
  for (let at = 0; at < length; at++) {
    if (!isDark(at)) continue;
    const start = at;
    while (at + 1 < length && isDark(at + 1) && key(at + 1) === key(start)) at++;
    found.push([start, at - start + 1]);
  }
  return found;
}
