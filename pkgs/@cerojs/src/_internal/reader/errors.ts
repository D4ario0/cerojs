import { TaggedError } from "../../tagged-error.ts";

/**
 * `read` found no code of its kind in the image, or could not decode the code. With a camera, try the next
 * frame.
 */
export class CodeNotFound
  extends /* @__PURE__ */ TaggedError("CodeNotFound")<{ message: string }> {}

/**
 * `read` cannot take the image: a side has more than 4,096 pixels, or the WebAssembly memory cannot grow to hold
 * the image. Make the image smaller.
 */
export class ImageTooLarge
  extends /* @__PURE__ */ TaggedError("ImageTooLarge")<{ message: string }> {}

/**
 * `read` got a bad image or bad options. `width` and `height` must be whole numbers above 0. `data` must have 3
 * or 4 bytes for each pixel. For a QR reader, `effort` must be 1 or more, and `timeoutMs` 0 or more.
 */
export class InvalidImage
  extends /* @__PURE__ */ TaggedError("InvalidImage")<{ message: string; cause: unknown }> {}

/**
 * The runtime could not compile or start the WebAssembly of the reader. In Cloudflare Workers, pass the compiled
 * module in the `module` option. In a web page, the Content Security Policy must allow `wasm-unsafe-eval`.
 */
export class ReaderUnavailable
  extends /* @__PURE__ */ TaggedError("ReaderUnavailable")<{
    message: string;
    cause: unknown;
  }> {}
