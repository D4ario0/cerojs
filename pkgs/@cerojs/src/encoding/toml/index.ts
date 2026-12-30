/**
 * Read and write TOML, for configuration files.
 *
 * A configuration file is also input, because a person writes it by hand. A port written as the string `"8080"`
 * should stop the deployment, not reach production. `decode` reads the text and validates it with your schema. A
 * TOML document is always an object.
 *
 * A date-time with an offset, such as `2026-10-21T10:30:00-05:00`, becomes a `Date`. A local date, time or
 * date-time does not identify one instant, so it stays a string, such as `"2026-10-21"`.
 *
 * @example
 * ```ts
 * import { Toml } from "cerojs/encoding";
 * import * as z from "zod";
 *
 * const Config = z.object({
 *   server: z.object({ port: z.number() }),
 * });
 *
 * Toml.decode(Config, "[server]\nport = 8_080"); // Ok({ server: { port: 8080 } })
 * Toml.stringify({ server: { port: 8080 } }); // Ok("[server]\nport = 8080\n")
 * ```
 * @module
 */

import { Result } from "../../result.ts";
import {
  parse as validate,
  type InferOutput,
  type SchemaError,
  type StandardSchemaV1,
} from "../../schema.ts";
import { messageOf, writing, type NotWritable } from "../not-writable.ts";
import { TomlError, TomlParser } from "./parser.ts";
import { printToml } from "./printer.ts";

export { TomlError };

/**
 * Read a TOML 1.1 document. The values are `unknown`. To validate them in the same call, use {@link decode}. An
 * integer outside the safe integer range of JavaScript gives a `TomlError`. `parse` does not round it.
 */
export const parse = (text: string): Result<Record<string, unknown>, TomlError> =>
  Result.try(
    () => new TomlParser(text.replace(/^\uFEFF/, "")).parse(),
    (cause: unknown) =>
      TomlError.is(cause)
        ? cause
        : // An unexpected exception, such as a stack overflow from deep nesting.
          TomlError.make({
            message: `Could not read it: ${messageOf(cause)}`,
            line: 0,
            column: 0,
            cause,
          }),
  );

/**
 * Read a document and validate it with a synchronous Standard Schema. Text that is not TOML is a `TomlError`,
 * with the line and column. A document with the wrong shape, or an asynchronous schema, gives a `SchemaError`.
 */
export const decode = <S extends StandardSchemaV1>(
  schema: S,
  text: string,
): Result<InferOutput<S>, TomlError | SchemaError> => {
  const parsed = parse(text);
  return parsed.ok ? validate(schema, parsed.value) : parsed;
};

/**
 * Write an object as a TOML document. `stringify` omits `undefined` properties. It applies `toJSON` methods, but
 * not to a `Date`. Inside each table, it writes plain values before nested tables, as TOML requires.
 *
 * These values give a `NotWritable`:
 *
 * - `null`, a cycle, a `BigInt`, a function or a symbol
 * - `undefined` inside an array
 * - an invalid `Date`
 * - a class instance without `toJSON`, except a `Date`
 * - a whole value that is not a plain object
 */
export const stringify = (value: object): Result<string, NotWritable> =>
  writing("TOML", () => printToml(value));
