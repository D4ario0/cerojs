/**
 * The requests of Koa in your logger: one line for each, with its status and how long it took.
 *
 * A 5xx carries the error that was thrown. A 4xx does not, since it is a mistake of the caller, and its stack
 * would look like a failure of yours.
 * @module
 */

import type { Logger } from "../logger.ts";
import { startRequest, type RequestOptions } from "./request.ts";

export type { RequestOptions } from "./request.ts";

/** The part of Koa's `Context` the middleware uses. */
export interface KoaContext {
  readonly method: string;
  readonly path: string;
  readonly status: number;
}

/**
 * A Koa middleware that writes one line per request, at `error` for a 5xx, `warn` for a 4xx and `info` for
 * the rest. A 5xx carries the error that was thrown. The query string is left out, since it can carry
 * secrets. Use it before the other middleware.
 *
 * Koa also prints errors by itself. Set `app.silent = true` to have them only here.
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

/** The status Koa answers a thrown error with, which it sets after every middleware has ended. */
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
