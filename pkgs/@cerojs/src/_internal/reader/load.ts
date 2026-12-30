import { decodeBase64 } from "../codec.ts";
import { Result } from "../../result.ts";
import { CodeNotFound, ImageTooLarge, InvalidImage, ReaderUnavailable } from "./errors.ts";

/**
 * The pixels of an image. `data` lists the pixels row by row from the top left. Each pixel is 4 bytes (red,
 * green, blue, alpha) or 3 bytes (red, green, blue).
 *
 * An `ImageData` fits this type. The reader ignores alpha.
 */
export interface Image {
  readonly width: number;
  readonly height: number;
  readonly data: Uint8Array | Uint8ClampedArray;
}

/** Finds a code of one kind in an image. It keeps nothing from one image to the next. */
export interface Reader<Options = undefined> {
  /** The text of one code in the image. */
  read(
    image: Image,
    options?: Options,
  ): Result<string, CodeNotFound | ImageTooLarge | InvalidImage>;
}

/** How to get the WebAssembly of a reader. */
export interface LoadOptions {
  /**
   * The compiled `.wasm` file of this reader, such as the import of `cerojs/qr/reader.wasm` for `qrReader`.
   * Cloudflare Workers need `module`, because they do not compile WebAssembly at runtime. Elsewhere, omit
   * `module`: the reader compiles its own copy.
   */
  readonly module?: WebAssembly.Module;
}

/** What the crates in `pkgs/_wasm` export: `shared/pixels.rs`, and where each one leaves the text. */
export interface Exports {
  readonly memory: WebAssembly.Memory;
  chunk(): number;
  begin(width: number, height: number, bytesPerPixel: number): number;
  push(length: number): number;
  output(): number;
}

export type Load<E extends Exports> = (module?: WebAssembly.Module) => Promise<E>;

/**
 * Compile a module once. The cache keeps the finished one, not the promise: in Workers a request cannot wait
 * for the promise of another. Reading never awaits, so readers can share it.
 */
export function wasm<E extends Exports>(base64: string): Load<E> {
  let own: E | undefined;
  const given = new WeakMap<WebAssembly.Module, E>();
  const start = async (module: WebAssembly.Module) =>
    (await WebAssembly.instantiate(module, {})).exports as unknown as E;
  return async (module) => {
    if (!module) return (own ??= await start(await WebAssembly.compile(decodeBase64(base64))));
    const known = given.get(module) ?? (await start(module));
    given.set(module, known);
    return known;
  };
}

// As in shared/pixels.rs, which checks them again.
const MAX_SIDE = 4096;
const CHUNK = 49_152;

/** Copy an image into the memory of the module. `false` if it is too large. Throws for data of another size. */
function send(module: Exports, { width, height, data }: Image): boolean {
  const pixels = width * height;
  const perPixel = data.length / pixels;
  if (
    !Number.isInteger(width) ||
    !Number.isInteger(height) ||
    width < 1 ||
    height < 1 ||
    (perPixel !== 3 && perPixel !== 4)
  ) {
    throw new TypeError(
      `expected data of 3 or 4 bytes for each pixel of ${width}x${height}, got ${data.length}`,
    );
  }
  if (width > MAX_SIDE || height > MAX_SIDE || !module.begin(width, height, perPixel)) return false;
  // After `begin`, which can move the memory.
  const chunk = new Uint8Array(module.memory.buffer, module.chunk(), CHUNK);
  for (let at = 0; at < data.length; at += CHUNK) {
    const piece = data.subarray(at, at + CHUNK);
    chunk.set(piece);
    module.push(piece.length);
  }
  return true;
}

/** `find` looks in the image that the module has, and gives its text. */
export const reader = <E extends Exports, Options = undefined>(
  name: string,
  load: Load<E>,
  find: (module: E, options: Options | undefined) => string | undefined,
) =>
  Result.fn(name)(async function* ({ module }: LoadOptions = {}) {
    const loaded = yield* Result.try(
      () => load(module),
      (cause) =>
        ReaderUnavailable.make({
          message: `${name}: this runtime does not compile WebAssembly`,
          cause,
        }),
    );
    const made: Reader<Options> = {
      read: (image, options) =>
        Result.try(
          () => {
            if (!send(loaded, image))
              return ImageTooLarge.fail({
                message: `An image of ${image.width}x${image.height} is too large to read`,
              });
            const text = find(loaded, options);
            return text === undefined
              ? CodeNotFound.fail({ message: "No code found in the image" })
              : Result.ok(text);
          },
          (cause: unknown) =>
            InvalidImage.make({
              message: `${name}: ${cause instanceof Error ? cause.message : String(cause)}`,
              cause,
            }),
        ),
    };
    return made;
  });
