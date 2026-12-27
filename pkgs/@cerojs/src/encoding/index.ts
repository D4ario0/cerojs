/**
 * Bytes, and the text and binary formats they are written in, one module each.
 *
 * What comes from outside is wrong sooner or later: a body cut in half, a file saved by another program, a
 * field that is not there. So reading returns a `Result` with the module's own error, such as `JsonError` or
 * `HexError`. And a name means the same everywhere: `Json`, `Yaml` and `Toml` have the same `parse`, `decode`
 * and `stringify`.
 *
 * Writing text fails with a `NotWritable`, the same for `Json`, `Yaml`, `Toml`, `Csv` and `Xml.document`: a value
 * with no form in the format, such as a cycle. `Compression`, `Png` and `Zip` have an error of their own.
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
