import { Result } from "../result.ts";
import { TaggedError } from "../tagged-error.ts";

/**
 * A writing function cannot write the value in the format, such as a cycle or a `BigInt` in JSON. Also for an
 * invalid writing option, such as a YAML `indent` of 0 or a CSV `delimiter` of two characters.
 */
export class NotWritable
  extends /* @__PURE__ */ TaggedError("NotWritable")<{
    message: string;
    /** The thrown value that stopped the writing, for example from your `toJSON` method. */
    cause?: unknown;
  }> {}

export const messageOf = (cause: unknown): string =>
  cause instanceof Error ? cause.message : String(cause);

/** Call `run`, which writes a value. Any exception from `run` becomes a `NotWritable`. */
export const writing = <T>(format: string, run: () => T): Result<T, NotWritable> =>
  Result.try(run, (cause: unknown) =>
    NotWritable.make({ message: `Could not write ${format}: ${messageOf(cause)}`, cause }),
  ) as Result<T, NotWritable>;
