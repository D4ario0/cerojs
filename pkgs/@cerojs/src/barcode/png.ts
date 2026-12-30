import { asInvalidDrawing, type InvalidDrawing, type Rect } from "../_internal/draw/common.ts";
import { image, type PngBase } from "../_internal/draw/png.ts";
import {
  ADVANCE,
  GLYPH_HEIGHT,
  GLYPH_WIDTH,
  SCALE,
  layout,
  type ImageOptions,
  type Renderer,
} from "./drawing.ts";
import { Result, type AsyncResult } from "../result.ts";

/** The options of `png`. The default margin is 11 modules, and the default scale is 2 pixels per module. */
export interface PngOptions extends PngBase, ImageOptions {}

/**
 * The characters from space to `~`, in 5x7 pixels. Each character takes 7 base-32 digits, one for each row from the
 * top. The bits of a digit are the pixels of the row.
 */
const FONT =
  "00000004444404aaa0000aavavaa4fke5u4op248j3cik8lid44800002488842842224804lel40044v4400000c48000v00000000cc" +
  "01248g0ehjlphe4c4444eeh1248vv2421he26aiv22vgu11he68guhhev124888ehhehheehhf12c0cc0cc00cc0c48248g84200v0v00" +
  "8421248eh12404eh1dlleehhvhhhuhhuhhuehggghesihhhisvgguggvvggugggehgnhhfhhhvhhhe44444e72222ichikokihggggggv" +
  "hrllhhhhhpljhhehhhhheuhhugggehhhliduhhukihfgge11uv444444hhhhhhehhhhha4hhhlllahha4ahhhhha444v1248gve88888e" +
  "0g84210e22222e4ah0000000000v842000000e1fhfggmphhu00egghe11djhhf00ehvge698s8880fhhf1eggmphhh40c444e20622ic" +
  "ggikokic44444e00qllhh00mphhh00ehhhe00uhugg00djf1100mpggg00ege1u88s889600hhhjd00hhha400hhlla00ha4ah00hhf1e" +
  "00v248v244844244444448442448008l200";
const FIRST = 32;
const LAST = 126;

/** The pixels of a text, as squares of `scale`. */
function* write(text: string, left: number, top: number, scale: number): Generator<Rect> {
  let at = left;
  for (const char of text) {
    const code = char.codePointAt(0)!;
    const glyph = ((code >= FIRST && code <= LAST ? code : 63) - FIRST) * GLYPH_HEIGHT; // 63 is "?"
    const start = Math.round(at * scale);
    for (let y = 0; y < GLYPH_HEIGHT; y++) {
      const bits = Number.parseInt(FONT[glyph + y]!, 32);
      for (let x = 0; x < GLYPH_WIDTH; x++) {
        if (bits & (1 << (GLYPH_WIDTH - 1 - x)))
          yield [start + x * scale, (top + y) * scale, scale, scale];
      }
    }
    at += ADVANCE;
  }
}

/**
 * Draw a PNG image, as bytes, without a canvas: for emails, PDF files and printers. The text under the bars uses a
 * built-in pixel font for ASCII.
 *
 * `png` gives an `InvalidDrawing` for options that it cannot draw, or for an image side of more than 16,384 pixels.
 * For long text, a smaller `scale` keeps the image under this limit.
 */
export const png = (
  options: PngOptions = {},
): Renderer<AsyncResult<Uint8Array<ArrayBuffer>, InvalidDrawing>> => ({
  render: (drawing) =>
    Result.try(async () => {
      const { scale = SCALE } = options;
      const { width, height, rects, text } = layout(drawing, options);
      return image(width, height, scale, options, rects, () =>
        text.flatMap((one) => [...write(one.text, one.left, one.top, scale)]),
      );
    }, asInvalidDrawing),
});
