/**
 * Structured logs that hide secrets and never throw.
 *
 * A `console.log("failed")` does not say which request, customer or error failed. A nearby log line can also
 * show a password in plain text.
 *
 * With `Logger`, each log line is an object that you can search. The `context` setting adds the fields of the
 * current request. The `redact` setting masks the values of the keys you name, before any sink receives them.
 * If a sink fails, your request continues.
 *
 * Make one logger for the app, and import it where you log. {@link Redacted} wraps a secret, so that you do not
 * print the secret by accident.
 *
 * | To send lines to | Use |
 * | --- | --- |
 * | The console, Workers Logs, Lambda | `Sink.console()`, the default |
 * | Sentry, as issues | `cerojs/logging/sink/sentry` |
 * | Anything with OpenTelemetry | `cerojs/logging/sink/otlp` |
 * | Somewhere else | Your own {@link Sink}, an object with `write` |
 *
 * Hono, Koa, Drizzle, Kysely, Better Auth and Effect can also write to your `Logger`. Each has its own import
 * under `cerojs/logging/adapter/`.
 *
 * @example
 * ```ts
 * import { AsyncLocalStorage } from "node:async_hooks";
 * import { Logger } from "cerojs/logging";
 *
 * export const request = new AsyncLocalStorage<{ requestId: string }>();
 * export const log = Logger.make({
 *   fields: { service: "billing" },
 *   context: () => request.getStore(),
 *   redact: [/password/i, /token/i, "authorization"],
 * });
 *
 * log.child("http").warn("request", { status: 401 });
 * // { timestamp: "2026-…", level: "warn", category: ["http"], message: "request",
 * //   service: "billing", requestId: "…", status: 401 }
 * ```
 * @module
 */

export { Logger, type Fields, type Settings } from "./logger.ts";
export type { Level, LogRecord } from "./record.ts";
export { Redacted } from "./redacted.ts";
export { Sink } from "./sink.ts";
export type { ConsoleOptions } from "./sink/console.ts";
