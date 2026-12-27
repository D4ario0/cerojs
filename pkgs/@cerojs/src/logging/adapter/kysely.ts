/**
 * The queries of Kysely in your logger, with how long each one took.
 *
 * So the slow one has a name, and a query that fails is an error with its SQL. The values stay out unless you
 * ask for them, since they come without a name to `redact` by.
 * @module
 */

import type { Logger } from "../logger.ts";
import type { QueryOptions } from "./query.ts";

export type { QueryOptions } from "./query.ts";

/** The part of Kysely's `LogEvent` the adapter uses. */
export interface KyselyEvent {
  readonly level: "query" | "error";
  readonly query: { readonly sql: string; readonly parameters: readonly unknown[] };
  readonly queryDurationMillis: number;
  readonly error?: unknown;
}

/**
 * The `log` of Kysely: a line for each query with how long it took. One that fails is written at `error`,
 * whatever `level` says.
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
