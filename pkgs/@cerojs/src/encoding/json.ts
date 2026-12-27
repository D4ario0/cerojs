/**
 * Read and write JSON, and check its shape in the same step.
 *
 * `JSON.parse` throws when the text is wrong, and gives you `any` when it is not. So a bad request becomes a
 * 500, and a missing field becomes an `undefined` three functions later. `decode` answers both where the data
 * comes in: text that is not JSON is a `JsonError`, and JSON of another shape is a `SchemaError`.
 *
 * Writing fails with a `NotWritable`: for a cycle or a `BigInt`, where `JSON.stringify` throws, and for a function,
 * where it returns `undefined` and the type says `string`.
 *
 * @example
 * ```ts
 * import { Json } from "cerojs/encoding";
 * import * as z from "zod";
 *
 * const Config = z.object({ port: z.number() });
 *
 * Json.decode(Config, '{"port":8080}'); // Ok({ port: 8080 })
 * Json.decode(Config, '{"port":"x"}'); // SchemaError
 * Json.decode(Config, "{ nope"); // JsonError
 * Json.stringify({ port: 8080 }); // Ok('{"port":8080}')
 * ```
 * @module
 */

import { Result } from "../result.ts";
import {
  parse as validate,
  type InferOutput,
  type SchemaError,
  type StandardSchemaV1,
} from "../schema.ts";
import { TaggedError } from "../tagged-error.ts";
import { writing, type NotWritable } from "./not-writable.ts";

/** The text is not valid JSON. */
export class JsonError
  extends /* @__PURE__ */ TaggedError("JsonError")<{
    cause: unknown;
    message: string;
  }> {}

/** Parse JSON text. The value is `unknown`: use {@link decode} to validate it in the same step. */
export const parse = (text: string): Result<unknown, JsonError> =>
  Result.try(
    () => JSON.parse(text) as unknown,
    (cause) => JsonError.make({ cause, message: "Invalid JSON" }),
  );

/**
 * Parse JSON text and validate it with a synchronous Standard Schema. An asynchronous one is a `SchemaError`:
 * pass the result of {@link parse} to `Schema.parseAsync`.
 */
export const decode = <S extends StandardSchemaV1>(
  schema: S,
  text: string,
): Result<InferOutput<S>, JsonError | SchemaError> => {
  const parsed = parse(text);
  return parsed.ok ? validate(schema, parsed.value) : parsed;
};

/**
 * Write a value as JSON, with the rules of `JSON.stringify`. A cycle, a `BigInt`, `undefined`, a function and a
 * symbol have no JSON form.
 */
export const stringify = (value: unknown): Result<string, NotWritable> =>
  writing("JSON", () => {
    const text = JSON.stringify(value) as string | undefined;
    if (text === undefined) throw new TypeError(`there is no JSON for ${typeof value}`);
    return text;
  });
