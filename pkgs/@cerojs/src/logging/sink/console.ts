import type { Level, LogRecord } from "../record.ts";
import type { Sink } from "../sink.ts";
import { pretty } from "./pretty.ts";

// `console.trace` prints a stack for every call.
const METHODS = {
  trace: "debug",
  debug: "debug",
  info: "info",
  warn: "warn",
  error: "error",
  fatal: "error",
} as const;
const FORMATS = {
  object: (record: LogRecord): unknown => record,
  json: (record: LogRecord) => JSON.stringify(record),
  pretty,
};

/** The options of `Sink.console`. */
export interface ConsoleOptions {
  /**
   * How to print a record. Default: `"object"`.
   *
   * - `"object"`: the record object, which Workers Logs indexes by field.
   * - `"json"`: a line of JSON, for hosts that read text, such as Lambda.
   * - `"pretty"`: a readable line, for your terminal.
   * - A function: the sink prints what it returns.
   */
  readonly format?: keyof typeof FORMATS | ((record: LogRecord) => unknown);
  /** The lowest level that this sink receives. Default: all levels. */
  readonly level?: Level;
}

/** Print each record with the console method of its level. */
export function consoleSink({ format = "object", level }: ConsoleOptions = {}): Sink {
  const render = typeof format === "function" ? format : FORMATS[format];
  return { level, write: (record) => console[METHODS[record.level]](render(record)) };
}
