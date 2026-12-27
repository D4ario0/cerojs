import type { Level, LogRecord } from "./record.ts";
import { consoleSink } from "./sink/console.ts";

/**
 * Where records go. Write your own as an object with a `write` method:
 *
 * ```ts
 * const webhook: Sink = {
 *   level: "error",
 *   write: record => fetch(url, { method: "POST", body: JSON.stringify(record) }),
 * };
 * ```
 */
export interface Sink {
  /** The lowest level it gets. The logger's own `level` applies first. */
  readonly level?: Level | undefined;
  /**
   * Take one record. Other sinks get the same object, so do not change it. Return a promise when it sends
   * something: the logger passes it to `waitUntil`. A throw, a rejection or a failed `Result` is reported
   * on `console.error`, and never reaches the code that logs. The next report comes after it worked again.
   */
  write(record: LogRecord): unknown;
}

/** The sink every logger has unless you give it others. Those for services are in `cerojs/logging/sink/`. */
export const Sink = { console: consoleSink };
