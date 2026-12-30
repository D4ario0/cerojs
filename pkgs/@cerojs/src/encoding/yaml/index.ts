/**
 * Read and write YAML 1.2, for configuration files.
 *
 * For `country: NO`, meaning Norway, many YAML readers return `false`. `Yaml` follows the YAML 1.2 core schema.
 * Only `true` and `false`, also capitalized or in capitals, are booleans. `yes`, `no`, `on` and dates are
 * strings. Parsed values are plain objects, arrays, strings, numbers, booleans and `null`.
 *
 * YAML numbers become JavaScript numbers, so quote an id with more than 15 digits.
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
 * Read one document. The value is `unknown`. To validate it in the same call, use {@link decode}. Empty text
 * gives `null`.
 *
 * `parse` supports anchors, aliases, merge keys (`<<`) and the core tags, such as `!!str`. These give a
 * `YamlError`, which has the line of the problem:
 *
 * - a custom tag
 * - a `? ` key
 * - a repeated key
 * - an alias that refers to a node that contains the alias
 * - a second document (to read several documents, use {@link parseAll})
 * - more than 1000 nested collections
 * - aliases that repeat more than 100,000 values
 * - merge keys that copy more than 100,000 keys
 */
export const parse = (text: string): Result<unknown, YamlError> =>
  readDocuments(text, 1).map((documents) => documents[0] ?? null) as Result<unknown, YamlError>;

/**
 * Read text with several documents, separated by `---`. Empty text gives `[]`. One invalid document makes the
 * whole call fail with a `YamlError`.
 */
export const parseAll = (text: string): Result<unknown[], YamlError> => readDocuments(text);

/** Read one document and validate it with a synchronous Standard Schema. */
export const decode = <S extends StandardSchemaV1>(
  schema: S,
  text: string,
): Result<InferOutput<S>, YamlError | SchemaError> => {
  const parsed = parse(text);
  return parsed.ok ? validate(schema, parsed.value) : parsed;
};

/** The layout of the YAML text. */
export interface WriteOptions {
  /** The number of spaces for each nesting level. A positive integer. Default: 2. */
  readonly indent?: number;
}

/**
 * Write a value as one document. As `JSON.stringify` does, it applies `toJSON` and omits `undefined` properties.
 * It quotes a string that YAML would read as another type, such as `"true"`. In an array, it writes `undefined`
 * as `null`.
 *
 * These give a `NotWritable`:
 *
 * - a cycle, a `BigInt`, a function or a symbol
 * - `undefined` as the whole value
 * - a class instance without `toJSON`, such as a `Map`
 * - a key longer than 1024 characters, or more than 1000 nested collections
 * - an `indent` that is not a positive integer
 */
export const stringify = (value: unknown, options?: WriteOptions): Result<string, NotWritable> =>
  writing("YAML", () => printDocument(value, "value", indentStep(options)));

/**
 * Write several documents into one text, separated by `---`, with the rules of {@link stringify}. If one value
 * cannot be written, the whole call fails with a `NotWritable`.
 */
export const stringifyAll = (
  values: Iterable<unknown>,
  options?: WriteOptions,
): Result<string, NotWritable> =>
  writing("YAML", () =>
    Array.from(values, (value, index) =>
      printDocument(value, `value[${index}]`, indentStep(options)),
    ).join("---\n"),
  );
