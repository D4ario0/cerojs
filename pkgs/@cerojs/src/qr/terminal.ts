import { asInvalidDrawing, type InvalidDrawing } from "../_internal/draw/common.ts";
import { image, type TerminalBase } from "../_internal/draw/terminal.ts";
import { layout, type Renderer } from "./drawing.ts";
import { Result } from "../result.ts";

/** The options of `terminal`. The default margin is 4 modules. */
export interface TerminalOptions extends TerminalBase {}

/**
 * Draw with block characters, for a terminal with light text on a dark background. For dark text on a light
 * background, set `invert: true`.
 *
 * Options that `terminal` cannot draw give an `InvalidDrawing`.
 */
export const terminal = (
  options: TerminalOptions = {},
): Renderer<Result<string, InvalidDrawing>> => ({
  render: (drawing) =>
    Result.try(() => {
      const { side, margin } = layout(drawing, options.margin);
      return image(
        side,
        side,
        options.invert,
        (x, y) => drawing.modules[y - margin]?.[x - margin] ?? false,
      );
    }, asInvalidDrawing),
});
