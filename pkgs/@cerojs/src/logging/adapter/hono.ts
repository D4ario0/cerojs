/**
 * Log each Hono request to your `Logger`, as one record with the status and the duration.
 *
 * You can search the records to find what happened at a given time. A 5xx record has the thrown error. A 4xx
 * record does not, because the caller made the mistake. A stack there would look like a server failure.
 * @module
 */

import type { Logger } from "../logger.ts";
import { startRequest, type RequestOptions } from "./request.ts";

export type { RequestOptions } from "./request.ts";

/** The part of the Hono `Context` that the middleware uses. */
export interface HonoContext {
  readonly req: { readonly method: string; readonly path: string };
  readonly res: { readonly status: number };
  readonly error: unknown;
}

/**
 * A Hono middleware that writes one record per request: `error` for a 5xx, `warn` for a 4xx and `info` for other
 * statuses. A 5xx record has the thrown error. The record omits the query string, which can contain secrets.
 * Register this middleware before the others.
 *
 * ```ts
 * app.use(logger(log.child("http")));
 *
 * // The route instead of the path, and a variable of your app
 * import { routePath } from "hono/route";
 * app.use(logger(log, {
 *   fields: (c: Context<Env>) => ({ route: routePath(c, -1), path: undefined, code: c.var.code }),
 * }));
 * ```
 */
export function logger<C extends HonoContext>(
  log: Logger,
  options: RequestOptions<C> = {},
): (c: C, next: () => Promise<void>) => Promise<void> {
  return async (c, next) => {
    const end = startRequest(log, c, options);
    const { method, path } = c.req;
    try {
      await next();
    } catch (error) {
      end({ method, path, status: 500, error }); // Hono 4 lets out what is not an `Error`
      throw error;
    }
    end({ method, path, status: c.res.status, error: c.error });
  };
}
