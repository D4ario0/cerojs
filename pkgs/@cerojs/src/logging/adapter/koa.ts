/**
 * Log each Koa request to your `Logger`, as one record with the status and the duration.
 *
 * A 5xx record has the thrown error. A 4xx record does not, because the caller made the mistake. A stack there
 * would look like a server failure.
 * @module
 */

import type { Logger } from "../logger.ts";
import { startRequest, type RequestOptions } from "./request.ts";

export type { RequestOptions } from "./request.ts";

/** The part of the Koa `Context` that the middleware uses. */
export interface KoaContext {
  readonly method: string;
  readonly path: string;
  readonly status: number;
}

/**
 * A Koa middleware that writes one record per request: `error` for a 5xx, `warn` for a 4xx and `info` for other
 * statuses. A 5xx record has the thrown error. The record omits the query string, which can contain secrets.
 * Register this middleware before the others.
 *
 * Koa also prints errors itself. To log errors only through your `Logger`, set `app.silent = true`.
 *
 * ```ts
 * app.use(logger(log.child("http")));
 * ```
 */
export function logger<C extends KoaContext>(
  log: Logger,
  options: RequestOptions<C> = {},
): (ctx: C, next: () => Promise<unknown>) => Promise<void> {
  return async (ctx, next) => {
    const end = startRequest(log, ctx, options);
    const { method, path } = ctx; // a router can change `path` on the way
    try {
      await next();
    } catch (error) {
      end({ method, path, status: statusOf(error), error });
      throw error;
    }
    end({ method, path, status: ctx.status });
  };
}

/** The status that Koa sends for a thrown error. Koa sets it after all middleware finishes. */
function statusOf(error: unknown): number {
  const { status, statusCode, code } = (error ?? {}) as {
    status?: unknown;
    statusCode?: unknown;
    code?: unknown;
  };
  if (code === "ENOENT") return 404;
  const given = status || statusCode;
  return typeof given === "number" && given >= 400 && given < 600 ? given : 500;
}
