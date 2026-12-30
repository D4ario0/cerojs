/**
 * Read and write JSON, and validate the shape of the data in one call.
 *
 * `JSON.parse` throws for invalid text and returns `any` for valid text. A bad request then becomes a 500
 * response. A missing field becomes an `undefined` that fails later, far from the input. `decode` checks both
 * problems when the data arrives. Text that is not JSON is a `JsonError`. JSON with the wrong shape is a
 * `SchemaError`.
 *
 * `stringify` fails with a `NotWritable` for a cycle or a `BigInt`, where `JSON.stringify` throws. It also fails
 * for a function as the whole value. `JSON.stringify` then returns `undefined`, although its type says `string`.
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

/** Parse JSON text. The result type is `unknown`. To validate the data in the same call, use {@link decode}. */
export const parse = (text: string): Result<unknown, JsonError> =>
  Result.try(
    () => JSON.parse(text) as unknown,
    (cause) => JsonError.make({ cause, message: "Invalid JSON" }),
  );

/**
 * Parse JSON text and validate the data with a synchronous Standard Schema. An asynchronous schema gives a
 * `SchemaError`. For an asynchronous schema, pass the value from {@link parse} to `Schema.parseAsync`.
 */
export const decode = <S extends StandardSchemaV1>(
  schema: S,
  text: string,
): Result<InferOutput<S>, JsonError | SchemaError> => {
  const parsed = parse(text);
  return parsed.ok ? validate(schema, parsed.value) : parsed;
};

/**
 * Write a value as JSON, with the rules of `JSON.stringify`. These values give a `NotWritable`:
 *
 * - a cycle or a `BigInt`, anywhere in the value
 * - `undefined`, a function or a symbol as the whole value
 *
 * `stringify` changes some values without an error:
 *
 * - It omits a property whose value is `undefined`, a function or a symbol.
 * - In an array, it writes those three as `null`.
 * - It writes `NaN` and `Infinity` as `null`.
 * - It writes a `Map` or a `Set` as `{}`.
 */
export const stringify = (value: unknown): Result<string, NotWritable> =>
  writing("JSON", () => {
    const text = JSON.stringify(value) as string | undefined;
    if (text === undefined) throw new TypeError(`there is no JSON for ${typeof value}`);
    return text;
  });
