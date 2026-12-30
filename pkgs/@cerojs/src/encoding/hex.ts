/**
 * Convert bytes to hexadecimal text and back.
 *
 * Digests, signatures and ids often use hexadecimal. A common handwritten decoder calls `parseInt(pair, 16)`,
 * which reads `"0g"` as 0 without an error. `decode` returns a `HexError` for an odd length or a character that
 * is not hexadecimal.
 *
 * @example
 * ```ts
 * import { Hex, Utf8 } from "cerojs/encoding";
 *
 * Hex.encode("hi"); // "6869"
 * Hex.decode("6869"); // Ok(Uint8Array [104, 105])
 * Hex.decode("6869").flatMap(bytes => Utf8.decode(bytes)); // Ok("hi")
 * Hex.decode("abc"); // HexError: odd length
 * ```
 * @module
 */

import { decodeHex, encodeHex } from "../_internal/codec.ts";
import { Result } from "../result.ts";
import { TaggedError } from "../tagged-error.ts";
import { encode as utf8 } from "./utf8.ts";

/** The text has an odd length or a character that is not hexadecimal. */
export class HexError
  extends /* @__PURE__ */ TaggedError("HexError")<{
    cause: unknown;
    message: string;
  }> {}

/** Write bytes, or the UTF-8 bytes of a string, as lowercase hex. */
export const encode = (data: string | Uint8Array): string =>
  encodeHex(typeof data === "string" ? utf8(data) : data);

/** Read hex in upper or lower case. */
export const decode = (text: string): Result<Uint8Array<ArrayBuffer>, HexError> =>
  Result.try(
    () => decodeHex(text),
    (cause) => HexError.make({ cause, message: "Invalid hex" }),
  );
