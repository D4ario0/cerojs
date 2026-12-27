/**
 * Read and write TOML, for configuration files.
 *
 * A configuration file is input too. Someone writes it by hand, and a port that says `"8080"` should stop the
 * deploy, not turn up in production. `decode` reads the file and checks it with your schema. A document is
 * always an object.
 *
 * A date with an offset, such as `2026-10-21T10:30:00-05:00`, becomes a `Date`. Local dates and times do not
 * say which moment they are, so they stay text: `"2026-10-21"`.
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
 * Read a TOML 1.1 document. The values are `unknown`: use {@link decode} to validate them in the same
 * step. An integer too large for a JavaScript number fails instead of being rounded.
 */
export const parse = (text: string): Result<Record<string, unknown>, TomlError> =>
  Result.try(
    () => new TomlParser(text.replace(/^\uFEFF/, "")).parse(),
    (cause: unknown) =>
      TomlError.is(cause)
        ? cause
        : // Such as nesting deeper than the stack.
          TomlError.make({
            message: `Could not read it: ${messageOf(cause)}`,
            line: 0,
            column: 0,
            cause,
          }),
  );

/** Read a document and validate it with a synchronous Standard Schema. */
export const decode = <S extends StandardSchemaV1>(
  schema: S,
  text: string,
): Result<InferOutput<S>, TomlError | SchemaError> => {
  const parsed = parse(text);
  return parsed.ok ? validate(schema, parsed.value) : parsed;
};

/**
 * Write an object as a document. `undefined` properties are left out, and `toJSON` is applied, except to
 * a `Date`. Inside each table, plain values come before nested tables, as TOML requires.
 * `null`, a cycle, a `BigInt`, a function and a symbol have no TOML form.
 */
export const stringify = (value: object): Result<string, NotWritable> =>
  writing("TOML", () => printToml(value));
