/**
 * Log the queries of Kysely to your `Logger`, with the duration of each query.
 *
 * You can find a slow query, and a failed query is an `error` record with its SQL. The adapter omits query values
 * unless you set `params: true`, because the values have no names for `redact` to match.
 * @module
 */

import type { Logger } from "../logger.ts";
import type { QueryOptions } from "./query.ts";

export type { QueryOptions } from "./query.ts";

/** The part of the `LogEvent` of Kysely that the adapter uses. */
export interface KyselyEvent {
  readonly level: "query" | "error";
  readonly query: { readonly sql: string; readonly parameters: readonly unknown[] };
  readonly queryDurationMillis: number;
  readonly error?: unknown;
}

/**
 * The `log` option of Kysely. It writes one record for each query, with the duration. It writes a failed query at
 * `error`, whatever the `level` option says.
 *
 * ```ts
 * const db = new Kysely<Database>({ dialect, log: logger(log.child("db")) });
 * ```
 */
export function logger(
  log: Logger,
  { level = "debug", params = false }: QueryOptions = {},
): (event: KyselyEvent) => void {
  return ({ level: kind, query, queryDurationMillis, error }) =>
    log.log(kind === "error" ? "error" : level, kind === "error" ? "query failed" : "query", {
      sql: query.sql,
      params: params ? query.parameters : undefined,
      durationMs: Math.round(queryDurationMillis),
      error,
    });
}
