/**
 * Convert text to UTF-8 bytes and back.
 *
 * By default, `TextDecoder` replaces malformed bytes with U+FFFD without an error. You can then save a customer
 * called `Jos�`. `decode` returns a `Utf8Error` instead, while you can still ask for the file again.
 *
 * @example
 * ```ts
 * import { Utf8 } from "cerojs/encoding";
 *
 * const bytes = Utf8.encode("hé"); // Uint8Array [104, 195, 169]
 * Utf8.decode(bytes); // Ok("hé")
 * Utf8.decode(bytes.subarray(0, 2)); // Utf8Error
 * ```
 * @module
 */

import { Result } from "../result.ts";
import { TaggedError } from "../tagged-error.ts";

/** The bytes are not valid UTF-8. */
export class Utf8Error
  extends /* @__PURE__ */ TaggedError("Utf8Error")<{
    cause: unknown;
    message: string;
  }> {}

const encoder = /* @__PURE__ */ new TextEncoder();
const decoder = /* @__PURE__ */ new TextDecoder("utf-8", { fatal: true });
const bomDecoder = /* @__PURE__ */ new TextDecoder("utf-8", { fatal: true, ignoreBOM: true });

/** The UTF-8 bytes of a string. Lone surrogates become U+FFFD. */
export const encode = (text: string): Uint8Array<ArrayBuffer> => encoder.encode(text);

/**
 * Decode UTF-8 bytes. By default, `decode` removes a leading byte order mark.
 *
 * @param options - The boolean option `keepBom`. `true` keeps a leading byte order mark in the text, for formats
 *   where the mark is data. `false`, the default, removes the mark.
 */
export const decode = (
  bytes: Uint8Array,
  options?: { readonly keepBom?: boolean },
): Result<string, Utf8Error> =>
  Result.try(
    () => (options?.keepBom ? bomDecoder : decoder).decode(bytes),
    (cause) => Utf8Error.make({ cause, message: "Invalid UTF-8" }),
  );
