/**
 * Log the queries of Drizzle to your `Logger`, with the request fields from `context`.
 *
 * The adapter logs only the SQL, unless you set `params: true`. Query values have no names, so `redact` cannot
 * tell a password hash from other values.
 * @module
 */

import type { Logger } from "../logger.ts";
import type { QueryOptions } from "./query.ts";

export type { QueryOptions } from "./query.ts";

/**
 * The `logger` option of Drizzle. It writes one record for each query, when Drizzle sends the query. Drizzle does
 * not report the duration or failure of a query.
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
