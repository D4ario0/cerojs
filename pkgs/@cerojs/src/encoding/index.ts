/**
 * Functions for bytes, and for text and binary formats, with one namespace for each.
 *
 * Input from outside your program can be wrong. Examples are a truncated body, a file from another program or a
 * missing field. Functions that read such input report a failure as an error value, such as `JsonError` or
 * `HexError`. They do not throw it. `Json`, `Yaml` and `Toml` each have `parse`, `decode` and `stringify`.
 *
 * `Json`, `Yaml`, `Toml`, `Csv` and `Xml.document` fail with `NotWritable` when they cannot write a value. An
 * example is a value that contains itself. `Compression`, `Png` and `Zip` report their own errors:
 * `CompressionError`, `PngError` and `ZipError`.
 * @module
 */

export * as Base64 from "./base64.ts";
export * as Bytes from "./bytes.ts";
export * as Checksum from "./checksum.ts";
export * as Compression from "./compression.ts";
export { NotWritable } from "./not-writable.ts";
export * as Csv from "./csv/index.ts";
export * as Hex from "./hex.ts";
export * as Json from "./json.ts";
export * as Png from "./png.ts";
export * as Toml from "./toml/index.ts";
export * as Utf8 from "./utf8.ts";
export * as Xml from "./xml/index.ts";
export * as Yaml from "./yaml/index.ts";
export * as Zip from "./zip/index.ts";
