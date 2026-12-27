import { TaggedError } from "../../tagged-error.ts";

/** There is no code of this kind in the image, or it cannot be read. With a camera, try the next frame. */
export class CodeNotFound
  extends /* @__PURE__ */ TaggedError("CodeNotFound")<{ message: string }> {}

/** The image has a side of more than 4,096 pixels, or does not fit in memory. Make it smaller first. */
export class ImageTooLarge
  extends /* @__PURE__ */ TaggedError("ImageTooLarge")<{ message: string }> {}

/**
 * The image or the options make no sense: the data is not 3 or 4 bytes for each pixel of `width` by `height`, or
 * the `effort` is less than 1.
 */
export class InvalidImage
  extends /* @__PURE__ */ TaggedError("InvalidImage")<{ message: string; cause: unknown }> {}

/**
 * The reader is WebAssembly, and this runtime does not compile it. In Cloudflare Workers, pass the `module`.
 * In a page, its content security policy needs `wasm-unsafe-eval`.
 */
export class ReaderUnavailable
  extends /* @__PURE__ */ TaggedError("ReaderUnavailable")<{
    message: string;
    cause: unknown;
  }> {}
