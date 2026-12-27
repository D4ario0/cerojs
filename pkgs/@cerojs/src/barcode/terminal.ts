import { asInvalidDrawing, type InvalidDrawing } from "../_internal/draw/common.ts";
import { image, type TerminalBase } from "../_internal/draw/terminal.ts";
import { MARGIN, checkBars, type Renderer } from "./drawing.ts";
import { Result } from "../result.ts";

/** By default the margin is 11 modules. */
export interface TerminalOptions extends TerminalBase {
  /** In modules: a line of text has two. 16 by default. */
  readonly barHeight?: number;
}

/**
 * Draw with block characters, for a terminal with light text on a dark background. It does not print the text
 * under the bars.
 *
 * It gives an `InvalidDrawing` for options that it cannot draw.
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
