/**
 * What JavaScript strings lack: identifier cases, slugs, and working with lines and lengths.
 *
 * A title has to become a URL, `user_id` has to become `userId`, and a long message has to go in pieces
 * without cutting an emoji in half. For the rest use the native methods. Only `truncate` and `chunks`
 * can fail, for a length that makes no sense.
 *
 * @example
 * ```ts
 * import { Str } from "cerojs/utils";
 *
 * Str.camelCase("user_id"); // "userId"
 * Str.slugify("Crème brûlée!"); // "creme-brulee"
 * Str.truncate("Hello, world", 8); // Ok("Hello, …")
 * ```
 * @module
 */

import { Result } from "../result.ts";
import { TaggedError } from "../tagged-error.ts";

/** The length is not a whole number, or is too small. */
export class InvalidLength
  extends /* @__PURE__ */ TaggedError("InvalidLength")<{
    length: number;
    message: string;
  }> {}

// -- cases --------------------------------------------------------------------------------------------

/**
 * Split an identifier or text into words, at anything that is not a letter or digit, and before the
 * capitals that start a word: `"parseHTTPServer_v2"` is `["parse", "HTTP", "Server", "v2"]`.
 */
export const words = (text: string): string[] =>
  text
    .replace(/([\p{Ll}\p{N}]\p{M}*)(\p{Lu})/gu, "$1 $2")
    .replace(/(\p{Lu})(\p{Lu}\p{Ll})/gu, "$1 $2")
    .match(/[\p{L}\p{M}\p{N}]+/gu) ?? [];

/** Make the first letter uppercase and leave the rest: `"élan vital"` is `"Élan vital"`. */
export const capitalize = (text: string): string =>
  text.replace(/^./su, (first) => first.toUpperCase());

/** Make the first letter lowercase and leave the rest: `"HelloWorld"` is `"helloWorld"`. */
export const uncapitalize = (text: string): string =>
  text.replace(/^./su, (first) => first.toLowerCase());

/** `"HTTP server"` is `"HttpServer"`. */
export const pascalCase = (text: string): string =>
  words(text)
    .map((word) => capitalize(word.toLowerCase()))
    .join("");

/** `"user_id"` is `"userId"`. */
export const camelCase = (text: string): string => uncapitalize(pascalCase(text));

/** `"userId"` is `"user_id"`. */
export const snakeCase = (text: string): string => words(text).join("_").toLowerCase();

/** `"userId"` is `"user-id"`. Letters keep their accents: for a URL use {@link slugify}. */
export const kebabCase = (text: string): string => words(text).join("-").toLowerCase();

/** `"userId"` is `"USER_ID"`. */
export const constantCase = (text: string): string => words(text).join("_").toUpperCase();

// -- slugs --------------------------------------------------------------------------------------------

// Letters that do not decompose into an ASCII one plus a mark.
const LETTERS: Record<string, string> = {
  ß: "ss",
  æ: "ae",
  œ: "oe",
  ø: "o",
  đ: "d",
  ð: "d",
  ł: "l",
  þ: "th",
  ı: "i",
};

/**
 * Turn text into the part of a URL that names it: lowercase ASCII letters and digits, with single
 * hyphens. Accents are dropped. The result is `""` when nothing is left, as for `"日本語"`.
 */
export const slugify = (text: string): string =>
  text
    .normalize("NFKD")
    .replace(/[\p{M}'’]/gu, "")
    .toLowerCase()
    .replace(/[ßæœøđðłþı]/g, (letter) => LETTERS[letter]!)
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-|-$/g, "");

/** Whether text is lowercase ASCII letters and digits, with single hyphens or underscores between them. */
export const isSlug = (text: string): boolean => /^[a-z0-9]+(?:[-_][a-z0-9]+)*$/.test(text);

/** Whether text is one or more ASCII digits. */
export const isDigits = (text: string): boolean => /^[0-9]+$/.test(text);

// -- lines --------------------------------------------------------------------------------------------

/** Split into lines, at any kind of line break. A final break does not add an empty line. */
export function lines(text: string): string[] {
  const all = text.split(/\r\n|\r|\n/);
  if (all.at(-1) === "") all.pop();
  return all;
}

/**
 * Remove the indentation all lines share, and a blank first and last line, so that text can be indented
 * with the code around it.
 *
 * @example
 * ```ts
 * import { Str } from "cerojs/utils";
 *
 * const query = Str.dedent(`
 *   SELECT *
 *     FROM users
 * `); // "SELECT *\n  FROM users"
 * ```
 */
export function dedent(text: string): string {
  const all = text.split(/\r\n|\r|\n/);
  if (all.length > 1 && all[0]!.trim() === "") all.shift();
  if (all.length > 1 && all.at(-1)!.trim() === "") all.pop();
  const indents = all.filter((line) => line.trim() !== "").map((line) => /^[ \t]*/.exec(line)![0]);
  let shared = indents[0] ?? "";
  for (const indent of indents) while (!indent.startsWith(shared)) shared = shared.slice(0, -1);
  return all.map((line) => (line.trim() === "" ? "" : line.slice(shared.length))).join("\n");
}

// -- lengths ------------------------------------------------------------------------------------------

const refuse = (name: string, length: number, least: number) =>
  InvalidLength.fail({
    length,
    message: `${name} must be a safe integer of at least ${least}, got ${length}`,
  });

/** Where to cut at or before `end` without splitting a character that takes two units, such as an emoji. */
const cut = (text: string, end: number): number => {
  const code = text.codePointAt(end - 1);
  return end < text.length && code !== undefined && code > 0xffff ? end - 1 : end;
};

/**
 * Shorten text to at most `max` units, as `length` counts them, with `suffix` included. Text that fits
 * is returned as it is.
 */
export function truncate(text: string, max: number, suffix = "…"): Result<string, InvalidLength> {
  if (!Number.isSafeInteger(max) || max < 0) return refuse("max", max, 0);
  if (text.length <= max) return Result.ok(text);
  if (suffix.length >= max) return Result.ok(suffix.slice(0, cut(suffix, max)));
  return Result.ok(text.slice(0, cut(text, max - suffix.length)) + suffix);
}

/** Split into pieces of at most `size` units, as `length` counts them. Characters are not split, so `size` is at least 2. */
export function chunks(text: string, size: number): Result<string[], InvalidLength> {
  if (!Number.isSafeInteger(size) || size < 2) return refuse("size", size, 2);
  const out: string[] = [];
  for (let start = 0; start < text.length;) {
    const end = cut(text, Math.min(start + size, text.length));
    out.push(text.slice(start, end));
    start = end;
  }
  return Result.ok(out);
}
