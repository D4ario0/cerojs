/**
 * Write QR codes, draw them as SVG, PNG or text for a terminal, and read them from the pixels of an image.
 *
 * Many sites that make QR codes put their own address in the middle, so the day they close, what you printed
 * stops working. Here the code has your text and nothing else, and it is made in your server or in the page.
 *
 * `Qr.encode` takes the text, and `render` a renderer, which decides how the code looks: `svg`, `png`,
 * `terminal` or your own {@link Renderer}. An app ships only the ones it uses.
 *
 * The encoder and the reader are ported from [`qr`](https://github.com/paulmillr/qr), by Paul Miller.
 *
 * @example
 * ```ts
 * import { Qr, png, svg } from "cerojs/qr";
 *
 * const qr = yield* Qr.encode("https://example.com"); // QrTooLong, InvalidRecovery
 * yield* qr.render(svg({ size: 200 })); // string, or InvalidDrawing
 * yield* qr.render(png({ scale: 8 })); // Uint8Array, or InvalidDrawing
 * ```
 *
 * `qrReader` is made of WebAssembly. Loading it is asynchronous, and reading is not. An app that only writes
 * codes does not ship it.
 *
 * @example
 * ```ts
 * import { qrReader } from "cerojs/qr";
 *
 * const reader = yield* qrReader(); // ReaderUnavailable
 * const text = yield* reader.read(context.getImageData(0, 0, width, height)); // CodeNotFound, ImageTooLarge, InvalidImage
 * ```
 *
 * @example Cloudflare Workers only take WebAssembly that is already compiled
 * ```ts
 * import module from "cerojs/qr/reader.wasm";
 *
 * const reader = yield* qrReader({ module });
 * ```
 * @module
 */

export { InvalidDrawing } from "../_internal/draw/common.ts";
export {
  CodeNotFound,
  ImageTooLarge,
  InvalidImage,
  ReaderUnavailable,
} from "../_internal/reader/errors.ts";
export type { Image, LoadOptions, Reader } from "../_internal/reader/load.ts";
export type { Drawing, Finder, Matrix, Renderer } from "./drawing.ts";
export { InvalidRecovery, QrTooLong } from "./errors.ts";
export { png, type PngOptions } from "./png.ts";
export { Qr, type QrOptions, type Recovery } from "./qr.ts";
export { qrReader, type QrReadOptions } from "./reader.ts";
export { svg, type CornerStyle, type Shape, type SvgOptions } from "./svg.ts";
export { terminal, type TerminalOptions } from "./terminal.ts";
