import type { Level, LogRecord } from "./record.ts";
import { consoleSink } from "./sink/console.ts";

/**
 * A destination for records. To write your own sink, make an object with a `write` method:
 *
 * ```ts
 * const webhook: Sink = {
 *   level: "error",
 *   // The logger reports a failed `Result`. A plain `fetch` does not fail on a 500.
 *   write: record => Http.post(url, { json: record }),
 * };
 * ```
 */
export interface Sink {
  /** The lowest level that this sink receives. The `level` of the logger applies first. Default: all levels. */
  readonly level?: Level | undefined;
  /**
   * Receive one record. Other sinks get the same object, so do not change it. If `write` sends data, return the
   * promise: the logger passes it to `waitUntil`.
   *
   * A throw, a rejection or a failed `Result` goes to `console.error`, and never reaches the code that logs. The
   * logger reports that sink again only after the sink succeeds and then fails.
   */
  write(record: LogRecord): unknown;
}

/** The built-in sink, which a logger uses by default. The sinks for services are under `cerojs/logging/sink/`. */
export const Sink = {
  /**
   * Print each record with the console method of its level. `trace` uses `console.debug`, and `fatal` uses
   * `console.error`. The default `format` is `"object"`. For hosts that read text, set `format` to `"json"` or
   * `"pretty"`.
   *
   * ```ts
   * Logger.make({ sink: Sink.console({ format: "pretty" }) });
   * ```
   */
  console: consoleSink,
};
