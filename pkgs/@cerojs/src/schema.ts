/**
 * Validate unknown input with any Standard Schema validator (Zod, Valibot, ArkType and others) and get a
 * `Result`.
 *
 * Each validator reports a rejection in its own format. `Schema.parse` and `Schema.parseAsync` return the same
 * `Result` for every validator. So the code that reads the result does not change when you change validators.
 *
 * The only failure is `SchemaError`, which keeps the validator's issues. When the validator itself throws, the
 * thrown value is in the `cause` of the `SchemaError`.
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

/** The schema rejected the input. `message` joins all issues as `path.to.field: message`. */
export class SchemaError
  extends /* @__PURE__ */ TaggedError("SchemaError")<{
    /** The validator's own issues, in the reported order. */
    issues: ReadonlyArray<StandardSchemaV1.Issue>;
    message: string;
    /** The value that the validator threw, if it threw. */
    cause?: unknown;
  }>
{
  /** Create the error for a list of issues. `message` joins the issues. */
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
 * Check input with a synchronous schema, and get what the schema produces, or a `SchemaError` with every issue.
 *
 * `parse` does not throw. It also returns a `SchemaError` when the schema throws, or when the schema validates
 * asynchronously. Use {@link parseAsync} for an asynchronous schema.
 *
 * For text input, use a decoder from `cerojs/encoding`, such as `Json.decode`. It parses and validates in one step.
 *
 * @param options - Standard Schema options, passed to the validator unchanged.
 *
 * @example
 * ```ts
 * import { Schema } from "cerojs";
 * import * as z from "zod";
 *
 * const Query = z.object({ page: z.coerce.number().int().positive() });
 *
 * const page = Schema.parse(Query, { page: "2" }).match({
 *   Ok: query => query.page, // 2, a number: what the schema produces
 *   SchemaError: () => 1,
 * });
 * ```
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
 * Check input with a schema that may be asynchronous, such as a schema with an `async` refinement. `parseAsync` also
 * accepts a synchronous schema. It returns `SchemaError` on failure, and its promise never rejects.
 *
 * @param options - Standard Schema options, passed to the validator unchanged.
 *
 * @example
 * ```ts
 * import { Result, Schema } from "cerojs";
 * import * as z from "zod";
 *
 * declare function isFree(name: string): Promise<boolean>;
 * const Signup = z.object({ name: z.string().refine(isFree, "Taken") });
 *
 * const signup = Result.fn("signup")(async function* (input: unknown) {
 *   const { name } = yield* Schema.parseAsync(Signup, input);
 *   return name;
 * }); // fails with SchemaError
 * ```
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
