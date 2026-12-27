/**
 * Bytes to Base64 text and back, in its two alphabets.
 *
 * `btoa` throws with an emoji, and mixing the alphabets is worse: it works until a token has a `+` or a `/` in
 * it. `encode` and `decode` use the standard alphabet (`+` and `/`) with padding. `encodeUrl` and `decodeUrl`
 * use the URL-safe one (`-` and `_`) without padding, for URLs, file names and JWTs. Each decoder rejects the
 * other's characters.
 *
 * @example
 * ```ts
 * import { Base64, Utf8 } from "cerojs/encoding";
 *
 * Base64.encode("hi?>"); // "aGk/Pg=="
 * Base64.encodeUrl("hi?>"); // "aGk_Pg"
 * Base64.decode("aGk/Pg==").flatMap(bytes => Utf8.decode(bytes)); // Ok("hi?>")
 * Base64.decode("aGk_Pg"); // Base64Error
 * ```
 * @module
 */

import { decodeBase64, encodeBase64 } from "../_internal/codec.ts";
import { Result } from "../result.ts";
import { TaggedError } from "../tagged-error.ts";
import { encode as utf8 } from "./utf8.ts";

/** The text is not valid Base64 in the alphabet it was read with. */
export class Base64Error
  extends /* @__PURE__ */ TaggedError("Base64Error")<{
    cause: unknown;
    message: string;
  }> {}

const toBytes = (data: string | Uint8Array) => (typeof data === "string" ? utf8(data) : data);

/** Write bytes, or the UTF-8 bytes of a string, as padded Base64. */
export const encode = (data: string | Uint8Array): string => encodeBase64(toBytes(data));

/** Read Base64. Padding is required. ASCII whitespace is ignored. */
export const decode = (text: string): Result<Uint8Array<ArrayBuffer>, Base64Error> =>
  Result.try(
    () => decodeBase64(text, { lastChunkHandling: "strict" }),
    (cause) => Base64Error.make({ cause, message: "Invalid Base64" }),
  );

/** Write bytes, or the UTF-8 bytes of a string, as URL-safe Base64 without padding. */
export const encodeUrl = (data: string | Uint8Array): string =>
  encodeBase64(toBytes(data), { alphabet: "base64url", omitPadding: true });

/**
 * Read URL-safe Base64, padded or not. ASCII whitespace is ignored, so two texts can decode to the
 * same bytes: compare the bytes, not the text.
 */
export const decodeUrl = (text: string): Result<Uint8Array<ArrayBuffer>, Base64Error> =>
  Result.try(
    () => decodeBase64(text, { alphabet: "base64url", lastChunkHandling: "loose" }),
    (cause) => Base64Error.make({ cause, message: "Invalid URL-safe Base64" }),
  );
