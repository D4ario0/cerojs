/**
 * Validate unknown input with any Standard Schema validator (Zod, Valibot, ArkType and others) and get a
 * `Result`.
 *
 * Every validator already knows how to say no, and each one says it in its own way. Here they all give the
 * same `Result`, so the rest of your code does not know which one you use, and changing it does not change
 * that code.
 *
 * The only failure is `SchemaError`, which keeps the validator's issues. When the validator itself throws, that is
 * its `cause`.
 *
 * @example
 * ```ts
 * import { Schema } from "cerojs";
 * import * as z from "zod";
 *
 * const User = z.object({
 *   name: z.string(),
 *   age: z.number(),
 * });
 *
 * const text = Schema.parse(User, { name: "Ada", age: "36" }).match({
 *   Ok: user => user.name,
 *   SchemaError: e => e.message, // "age: Invalid input: expected number, received string"
 * });
 * ```
 * @module
 */

import type { StandardSchemaV1 } from "../../_internal/src/standard-schema/StandardSchema.ts";
import { Result, type AsyncResult } from "./result.ts";
import { TaggedError } from "./tagged-error.ts";

/** The contract implemented by Standard Schema v1 libraries. */
export type { StandardSchemaV1 };

/** What a schema accepts, before its transformations. */
export type InferInput<S extends StandardSchemaV1> = StandardSchemaV1.InferInput<S>;

/** What a schema produces, after its transformations. */
export type InferOutput<S extends StandardSchemaV1> = StandardSchemaV1.InferOutput<S>;

/** The input was rejected. `message` joins all issues as `path.to.field: message`. */
export class SchemaError
  extends /* @__PURE__ */ TaggedError("SchemaError")<{
    /** The validator's own issues, in the order it reported them. */
    issues: ReadonlyArray<StandardSchemaV1.Issue>;
    message: string;
    /** What the validator threw, if it did. */
    cause?: unknown;
  }>
{
  /** Create the error for a list of issues, with the message that joins them. */
  static from(issues: ReadonlyArray<StandardSchemaV1.Issue>): SchemaError {
    return SchemaError.make({ issues, message: issues.map(formatIssue).join("; ") });
  }
}

function formatIssue({ path, message }: StandardSchemaV1.Issue): string {
  if (!path?.length) return message;
  return `${path.map((segment) => String(typeof segment === "object" ? segment.key : segment)).join(".")}: ${message}`;
}

function toResult<T>(result: StandardSchemaV1.Result<unknown>): Result<T, SchemaError> {
  // The schema's output type describes what its validator returns.
  if (!result.issues) return Result.ok(result.value as T) as Result<T, SchemaError>;
  return Result.error(SchemaError.from(result.issues)) as Result<T, SchemaError>;
}

function broken(message: string, cause?: unknown): SchemaError {
  return SchemaError.make({ issues: [{ message }], message, cause });
}

const threw = (cause: unknown): SchemaError =>
  broken(`The schema threw: ${cause instanceof Error ? cause.message : String(cause)}`, cause);

/**
 * Validate with a synchronous schema. An asynchronous one is a `SchemaError`: use {@link parseAsync} for it.
 *
 * @param options - Passed on to the validator.
 */
export function parse<S extends StandardSchemaV1>(
  schema: S,
  input: unknown,
  options?: StandardSchemaV1.Options,
): Result<InferOutput<S>, SchemaError> {
  return Result.try(() => {
    const result = schema["~standard"].validate(input, options);
    if (!("then" in result)) return toResult<InferOutput<S>>(result);
    // Validation already started: observe a rejection so it is not reported as unhandled.
    Promise.resolve(result).catch(() => {});
    return Result.error(broken("The schema validates asynchronously. Use Schema.parseAsync"));
  }, threw) as Result<InferOutput<S>, SchemaError>;
}

/**
 * Validate with a schema that may be asynchronous, such as one with an `async` refinement.
 *
 * @param options - Passed on to the validator.
 */
export function parseAsync<S extends StandardSchemaV1>(
  schema: S,
  input: unknown,
  options?: StandardSchemaV1.Options,
): AsyncResult<InferOutput<S>, SchemaError> {
  return Result.fromAsync(async () => {
    try {
      return toResult<InferOutput<S>>(await schema["~standard"].validate(input, options));
    } catch (cause) {
      return Result.error(threw(cause)) as Result<InferOutput<S>, SchemaError>;
    }
  }) as AsyncResult<InferOutput<S>, SchemaError>;
}
