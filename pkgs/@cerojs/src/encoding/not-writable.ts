import { Result } from "../result.ts";
import { TaggedError } from "../tagged-error.ts";

/**
 * The value has no form in the format, such as a cycle or a `BigInt` in JSON, or an option of how to write it
 * makes no sense.
 */
export class NotWritable
  extends /* @__PURE__ */ TaggedError("NotWritable")<{
    message: string;
    /** What was thrown, for example by a `toJSON` of yours. */
    cause?: unknown;
  }> {}

export const messageOf = (cause: unknown): string =>
  cause instanceof Error ? cause.message : String(cause);

/** Run what writes a value. Whatever it throws is a `NotWritable`. */
export const writing = <T>(format: string, run: () => T): Result<T, NotWritable> =>
  Result.try(run, (cause: unknown) =>
    NotWritable.make({ message: `Could not write ${format}: ${messageOf(cause)}`, cause }),
  ) as Result<T, NotWritable>;
