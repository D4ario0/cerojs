/**
 * Structured logs that hide secrets and never throw.
 *
 * `console.log("failed")` is enough until the night you need it. Then it does not say which request it was,
 * which customer or which error, and three lines above there is a password in plain text.
 *
 * Here each line is an object that you can search. It carries the fields of its request, and `redact` masks
 * the keys you name before anything is written. If a sink fails, your request goes on.
 *
 * Make one logger for the app, and import it where you log. {@link Redacted} wraps a secret so it cannot be
 * printed by accident.
 *
 * | To send lines to | Use |
 * | --- | --- |
 * | The console, Workers Logs, Lambda | `Sink.console()`, the default |
 * | Sentry, as issues | `cerojs/logging/sink/sentry` |
 * | Anything with OpenTelemetry | `cerojs/logging/sink/otlp` |
 * | Somewhere else | Your own {@link Sink}, an object with `write` |
 *
 * Hono, Koa, Drizzle, Kysely, Better Auth and Effect can write to it too, each with its import in
 * `cerojs/logging/adapter/`.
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
