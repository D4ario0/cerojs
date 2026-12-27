/**
 * Write barcodes, draw them as SVG, PNG or text for a terminal, and read them from the pixels of an image.
 *
 * A wrong digit on a label is found at the till, with people waiting. The last digit of an EAN or a UPC is
 * there to catch it. Leave it out and `encode` works it out. Pass it, and a wrong one is a `WrongCheckDigit`
 * before you print a thousand.
 *
 * `encode` takes the text, and `render` a renderer, which decides how the code looks: `svg`, `png`, `terminal`
 * or your own {@link Renderer}. An app ships only the ones it uses. For QR codes there is `cerojs/qr`.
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
 * Each kind of barcode has its reader, made of WebAssembly. Loading it is asynchronous, and reading is not. An
 * app ships only the readers it uses.
 *
 * @example
 * ```ts
 * import { ean13Reader } from "cerojs/barcode";
 *
 * const reader = yield* ean13Reader(); // ReaderUnavailable
 * const digits = yield* reader.read(context.getImageData(0, 0, width, height)); // CodeNotFound, ImageTooLarge, InvalidImage
 * ```
 *
 * @example Cloudflare Workers only take WebAssembly that is already compiled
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
