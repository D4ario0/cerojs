/**
 * The requests of Hono in your logger: one line for each, with its status and how long it took.
 *
 * You can answer "what happened at 10:42?" with a search. A 5xx carries the error that was thrown. A 4xx does
 * not, since it is a mistake of the caller, and its stack would look like a failure of yours.
 * @module
 */

import type { Logger } from "../logger.ts";
import { startRequest, type RequestOptions } from "./request.ts";

export type { RequestOptions } from "./request.ts";

/** The part of Hono's `Context` the middleware uses. */
export interface HonoContext {
  readonly req: { readonly method: string; readonly path: string };
  readonly res: { readonly status: number };
  readonly error: unknown;
}

/**
 * A Hono middleware that writes one line per request, at `error` for a 5xx, `warn` for a 4xx and `info`
 * for the rest. A 5xx carries the error that was thrown. The query string is left out, since it can
 * carry secrets. Use it before the other middleware.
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
