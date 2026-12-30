import type { Fields, Logger } from "../logger.ts";

/** The options of the request middleware for Hono and Koa. */
export interface RequestOptions<Context> {
  /**
   * Returns more fields for the request record. The middleware calls it after the request finishes. A returned key
   * replaces the default field, and the value `undefined` removes the field.
   *
   * Annotate the type of `context`, because TypeScript cannot infer it from `app.use`. If `fields` throws, the record
   * has `fieldsError` instead, and the request continues.
   */
  readonly fields?: (context: Context) => Fields;
}

interface Outcome {
  readonly method: string;
  readonly path: string;
  readonly status: number;
  readonly error?: unknown;
}

/** Start timing a request. When the request ends, call the returned function to write the record. */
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
      // A 4xx is a mistake of the caller. A stack would make it look like a server failure.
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
    return { fieldsError: cause }; // a logging failure must not break the request
  }
}
