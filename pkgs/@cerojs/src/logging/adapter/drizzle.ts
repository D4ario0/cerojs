/**
 * The queries of Drizzle in your logger, next to the request that made them.
 *
 * Only the SQL, unless you ask for the values. They come without a name, so nothing could tell a password hash
 * from the rest.
 * @module
 */

import type { Logger } from "../logger.ts";
import type { QueryOptions } from "./query.ts";

export type { QueryOptions } from "./query.ts";

/**
 * The `logger` of Drizzle: a line for each query, as it is sent. Drizzle does not say how long one took or
 * whether it failed.
 *
 * ```ts
 * const db = drizzle(env.DB, { logger: logger(log.child("db")) });
 * ```
 */
export function logger(
  log: Logger,
  { level = "debug", params = false }: QueryOptions = {},
): { logQuery(query: string, params: unknown[]): void } {
  return {
    logQuery: (sql, values) =>
      log.log(level, "query", { sql, params: params ? values : undefined }),
  };
}
