/**
 * Read and write YAML 1.2, for configuration files.
 *
 * You write `country: NO` for Norway, and many YAML readers give you `false`. In this one only `true` and
 * `false` are booleans: `yes`, `no` and `on` are text, and so are dates. Values are plain objects, arrays,
 * strings, numbers, booleans and `null`.
 *
 * Numbers are JavaScript numbers, so quote an id with more than 15 digits.
 *
 * @example
 * ```ts
 * import { Yaml } from "cerojs/encoding";
 * import * as z from "zod";
 *
 * const Config = z.object({
 *   port: z.number(),
 *   hosts: z.array(z.string()),
 * });
 *
 * Yaml.decode(Config, "port: 8080\nhosts: [a, b]"); // Ok({ port: 8080, hosts: ["a", "b"] })
 * Yaml.stringify({ port: 8080, hosts: ["a", "b"] }); // Ok("port: 8080\nhosts:\n  - a\n  - b\n")
 * ```
 * @module
 */

import type { Result } from "../../result.ts";
import {
  parse as validate,
  type InferOutput,
  type SchemaError,
  type StandardSchemaV1,
} from "../../schema.ts";
import { writing, type NotWritable } from "../not-writable.ts";
import { readDocuments, type YamlError } from "./parser.ts";
import { indentStep, printDocument } from "./printer.ts";

export { YamlError } from "./parser.ts";

/**
 * Read one document. The value is `unknown`: use {@link decode} to validate it in the same step. Empty
 * text is `null`.
 *
 * Anchors, aliases, merge keys (`<<`) and the core tags such as `!!str` work. Custom tags, `? ` keys and
 * aliases that contain themselves fail, and so do aliases that would expand to a huge value.
 */
export const parse = (text: string): Result<unknown, YamlError> =>
  readDocuments(text, 1).map((documents) => documents[0] ?? null) as Result<unknown, YamlError>;

/** Read a file with several documents, separated by `---`. */
export const parseAll = (text: string): Result<unknown[], YamlError> => readDocuments(text);

/** Read one document and validate it with a synchronous Standard Schema. */
export const decode = <S extends StandardSchemaV1>(
  schema: S,
  text: string,
): Result<InferOutput<S>, YamlError | SchemaError> => {
  const parsed = parse(text);
  return parsed.ok ? validate(schema, parsed.value) : parsed;
};

/** How to lay out the text. */
export interface WriteOptions {
  /** Spaces per level. Default: 2. */
  readonly indent?: number;
}

/**
 * Write a value as one document. As in JSON, `toJSON` is applied and `undefined` properties are left
 * out. Text that YAML would read as something else, such as `"true"`, is quoted.
 * A cycle, a `BigInt`, a function and a symbol have no YAML form.
 */
export const stringify = (value: unknown, options?: WriteOptions): Result<string, NotWritable> =>
  writing("YAML", () => printDocument(value, "value", indentStep(options)));

/** Write several documents into one text, separated by `---`. */
export const stringifyAll = (
  values: Iterable<unknown>,
  options?: WriteOptions,
): Result<string, NotWritable> =>
  writing("YAML", () =>
    Array.from(values, (value, index) =>
      printDocument(value, `value[${index}]`, indentStep(options)),
    ).join("---\n"),
  );
