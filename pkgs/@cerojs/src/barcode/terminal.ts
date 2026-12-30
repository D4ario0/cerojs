import { asInvalidDrawing, type InvalidDrawing } from "../_internal/draw/common.ts";
import { image, type TerminalBase } from "../_internal/draw/terminal.ts";
import { MARGIN, checkBars, type Renderer } from "./drawing.ts";
import { Result } from "../result.ts";

/** The options of `terminal`. The default margin is 11 modules. */
export interface TerminalOptions extends TerminalBase {
  /** The bar height in modules, 16 by default. One line of terminal text holds two modules. */
  readonly barHeight?: number;
}

/**
 * Draw with block characters, for a terminal with light text on a dark background. For dark text on a light
 * background, set `invert: true`. `terminal` does not print the text under the bars.
 *
 * Options that `terminal` cannot draw give an `InvalidDrawing`.
 */
export const terminal = ({
  margin = MARGIN,
  barHeight = 16,
  invert,
}: TerminalOptions = {}): Renderer<Result<string, InvalidDrawing>> => ({
  render: (drawing) =>
    Result.try(() => {
      checkBars(drawing, margin, barHeight);
      const { modules } = drawing;
      return image(
        modules.length + 2 * margin,
        barHeight + 2 * margin,
        invert,
        (x, y) => y >= margin && y < margin + barHeight && (modules[x - margin] ?? false),
      );
    }, asInvalidDrawing),
});
