import { asInvalidDrawing, type InvalidDrawing } from "../_internal/draw/common.ts";
import { image, type PngBase } from "../_internal/draw/png.ts";
import { SCALE, layout, type Renderer } from "./drawing.ts";
import { Result, type AsyncResult } from "../result.ts";

/** The options of `png`. The default margin is 4 modules, and the default scale is 4 pixels per module. */
export interface PngOptions extends PngBase {}

/**
 * Draw a PNG image, as bytes, without a canvas: for emails, PDF files and printers.
 *
 * `png` gives an `InvalidDrawing` for options that it cannot draw, or for an image side of more than 16,384 pixels.
 *
 * @example
 * ```ts
 * const image = yield* qr.render(png({ scale: 8 }));
 * return new Response(image, { headers: { "content-type": "image/png" } });
 * ```
 */
export const png = (
  options: PngOptions = {},
): Renderer<AsyncResult<Uint8Array<ArrayBuffer>, InvalidDrawing>> => ({
  render: (drawing) =>
    Result.try(async () => {
      const { side, rects } = layout(drawing, options.margin);
      return image(side, side, options.scale ?? SCALE, options, rects);
    }, asInvalidDrawing),
});
