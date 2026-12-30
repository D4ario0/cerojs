import { asInvalidDrawing, type InvalidDrawing } from "../_internal/draw/common.ts";
import {
  attributes,
  decimals,
  escape,
  image,
  rectangle,
  type SvgBase,
} from "../_internal/draw/svg.ts";
import {
  GLYPH_HEIGHT,
  SCALE,
  layout,
  textWidth,
  type Drawing,
  type ImageOptions,
  type Renderer,
} from "./drawing.ts";
import { Result } from "../result.ts";

/** The options of `svg`. The default margin is 11 modules, and the default scale is 2 pixels per module. */
export interface SvgOptions extends SvgBase, ImageOptions {
  /** The font family of the text under the bars, `monospace` by default. */
  readonly fontFamily?: string;
}

function draw(drawing: Drawing, options: SvgOptions): string {
  const { color = "#000", fontFamily = "monospace" } = options;
  const { width, height, rects, text } = layout(drawing, options);
  const bars = `<path${attributes({ d: rects.map(rectangle).join(""), fill: color })}/>`;
  const texts = text.map(
    (one) =>
      `<text${attributes({
        x: decimals(one.left + textWidth(one.text) / 2),
        y: one.top + GLYPH_HEIGHT,
        "text-anchor": "middle",
        "font-family": fontFamily,
        "font-size": 10,
        fill: color,
      })}>${escape(one.text)}</text>`,
  );
  return image(
    width,
    height,
    options.size === undefined ? { scale: SCALE, ...options } : options,
    true,
    bars + texts.join(""),
  );
}

/**
 * Draw an SVG image, as text. `svg` escapes your option values, so you can insert the output into a page as it is.
 *
 * Options that `svg` cannot draw give an `InvalidDrawing`.
 */
export const svg = (options: SvgOptions = {}): Renderer<Result<string, InvalidDrawing>> => ({
  render: (drawing) => Result.try(() => draw(drawing, options), asInvalidDrawing),
});
