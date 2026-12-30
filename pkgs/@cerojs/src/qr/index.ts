/**
 * Write QR codes, draw them as SVG, PNG or text for a terminal, and read them from the pixels of an image.
 *
 * Many QR code sites encode their own URL, which redirects to yours. When such a site closes, your printed codes
 * stop working. `Qr.encode` stores only your text, and your server or page creates the code.
 *
 * `Qr.encode` takes the text. `qr.render` takes a renderer, which decides the look: `svg`, `png`, `terminal` or
 * your own {@link Renderer}. A bundle includes only the renderers that the app uses.
 *
 * We ported the encoder and the reader from [`qr`](https://github.com/paulmillr/qr), by Paul Miller.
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
 * The reader from `qrReader` is WebAssembly. Loading the reader is asynchronous, and `read` is synchronous. An app
 * that only creates codes does not bundle the reader.
 *
 * @example
 * ```ts
 * import { qrReader } from "cerojs/qr";
 *
 * const reader = yield* qrReader(); // ReaderUnavailable
 * const text = yield* reader.read(context.getImageData(0, 0, width, height)); // CodeNotFound, ImageTooLarge, InvalidImage
 * ```
 *
 * @example Cloudflare Workers accept only precompiled WebAssembly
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
