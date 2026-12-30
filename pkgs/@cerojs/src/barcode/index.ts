/**
 * Write barcodes, draw them as SVG, PNG or text for a terminal, and read them from the pixels of an image.
 *
 * A wrong digit on a printed label often shows up only at the checkout. The last digit of an EAN or UPC code is a
 * check digit that catches this error. If you omit the check digit, `encode` computes it. If you pass a wrong check
 * digit, `encode` returns `WrongCheckDigit` before you print.
 *
 * `encode` takes the text. `render` takes a renderer, which decides the look: `svg`, `png`, `terminal` or your own
 * {@link Renderer}. A bundle includes only the renderers that the app uses. For QR codes, use `cerojs/qr`.
 *
 * @example
 * ```ts
 * import { Ean13, svg } from "cerojs/barcode";
 *
 * const product = yield* Ean13.encode("400638133393"); // InvalidBarcode, WrongCheckDigit
 * product.text; // "4006381333931"
 * yield* product.render(svg({ barHeight: 40 })); // string, or InvalidDrawing
 * ```
 *
 * Each kind of barcode has its own WebAssembly reader. Loading a reader is asynchronous, and `read` is synchronous.
 * A bundle includes only the readers that the app uses.
 *
 * @example
 * ```ts
 * import { ean13Reader } from "cerojs/barcode";
 *
 * const reader = yield* ean13Reader(); // ReaderUnavailable
 * const digits = yield* reader.read(context.getImageData(0, 0, width, height)); // CodeNotFound, ImageTooLarge, InvalidImage
 * ```
 *
 * @example Cloudflare Workers accept only precompiled WebAssembly
 * ```ts
 * import ean from "cerojs/barcode/ean.wasm"; // for EAN-13, EAN-8 and UPC-A
 * import code128 from "cerojs/barcode/code128.wasm";
 *
 * const products = yield* ean13Reader({ module: ean });
 * const labels = yield* code128Reader({ module: code128 });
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
export { Code128 } from "./code128.ts";
export type { Drawing, ImageOptions, Range, Renderer, TextSpan } from "./drawing.ts";
export { Ean13, Ean8, UpcA } from "./ean.ts";
export { InvalidBarcode, WrongCheckDigit } from "./errors.ts";
export { png, type PngOptions } from "./png.ts";
export { code128Reader, ean13Reader, ean8Reader, upcAReader } from "./readers.ts";
export { svg, type SvgOptions } from "./svg.ts";
export { terminal, type TerminalOptions } from "./terminal.ts";
