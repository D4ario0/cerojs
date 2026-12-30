/**
 * Convert bytes to Base64 text and back, in the standard and the URL-safe alphabet.
 *
 * `btoa` throws for an emoji. Mixed alphabets cause a worse bug: decoding works until a token contains `+` or `/`.
 *
 * | Functions | Alphabet | Padding when writing | Use |
 * | --- | --- | --- | --- |
 * | `encode`, `decode` | standard, with `+` and `/` | yes | general Base64 |
 * | `encodeUrl`, `decodeUrl` | URL-safe, with `-` and `_` | no | URLs, file names and JWTs |
 *
 * `decode` rejects `-` and `_`. `decodeUrl` rejects `+` and `/`.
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

/** The text is not valid Base64 in the alphabet of the decoding function, `decode` or `decodeUrl`. */
export class Base64Error
  extends /* @__PURE__ */ TaggedError("Base64Error")<{
    cause: unknown;
    message: string;
  }> {}

const toBytes = (data: string | Uint8Array) => (typeof data === "string" ? utf8(data) : data);

/** Write bytes, or the UTF-8 bytes of a string, as padded Base64. */
export const encode = (data: string | Uint8Array): string => encodeBase64(toBytes(data));

/** Read standard Base64. The text must have correct padding. `decode` ignores ASCII whitespace. */
export const decode = (text: string): Result<Uint8Array<ArrayBuffer>, Base64Error> =>
  Result.try(
    () => decodeBase64(text, { lastChunkHandling: "strict" }),
    (cause) => Base64Error.make({ cause, message: "Invalid Base64" }),
  );

/** Write bytes, or the UTF-8 bytes of a string, as URL-safe Base64 without padding. */
export const encodeUrl = (data: string | Uint8Array): string =>
  encodeBase64(toBytes(data), { alphabet: "base64url", omitPadding: true });

/**
 * Read URL-safe Base64, with or without padding. `decodeUrl` ignores ASCII whitespace. Different texts can
 * therefore decode to equal bytes, so compare the decoded bytes, not the texts.
 */
export const decodeUrl = (text: string): Result<Uint8Array<ArrayBuffer>, Base64Error> =>
  Result.try(
    () => decodeBase64(text, { alphabet: "base64url", lastChunkHandling: "loose" }),
    (cause) => Base64Error.make({ cause, message: "Invalid URL-safe Base64" }),
  );
