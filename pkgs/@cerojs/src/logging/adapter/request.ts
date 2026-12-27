import type { Fields, Logger } from "../logger.ts";

/** What to add to the line of a request. */
export interface RequestOptions<Context> {
  /**
   * More fields, read once the response is known. They replace those of the line, and `undefined` removes
   * one. Write the type of the context, which cannot be inferred from `app.use`.
   */
  readonly fields?: (context: Context) => Fields;
}

interface Outcome {
  readonly method: string;
  readonly path: string;
  readonly status: number;
  readonly error?: unknown;
}

/** Start timing a request. Call the result once it is over, to write its line. */
export function startRequest<Context>(
  log: Logger,
  context: Context,
  options: RequestOptions<Context>,
): (outcome: Outcome) => void {
  const start = performance.now();
  return ({ method, path, status, error }) => {
    const durationMs = Math.round(performance.now() - start);
    const level = status >= 500 ? "error" : status >= 400 ? "warn" : "info";
    log.log(level, "request", {
      method,
      path,
      status,
      durationMs,
      // A 4xx is the caller's mistake. Its stack would only look like a failure of ours.
      ...(status >= 500 && { error }),
      ...readFields(context, options),
    });
  };
}

function readFields<Context>(
  context: Context,
  { fields }: RequestOptions<Context>,
): Fields | undefined {
  try {
    return fields?.(context);
  } catch (cause) {
    return { fieldsError: cause }; // logging does not break the request
  }
}
