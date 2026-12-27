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

/** How to print, for the place that reads the console. */
export interface ConsoleOptions {
  /**
   * Default: `"object"`, which Workers Logs indexes by field. Use `"json"` for hosts that read lines of
   * text, such as Lambda, `"pretty"` for your terminal, or a function that returns what to print.
   */
  readonly format?: keyof typeof FORMATS | ((record: LogRecord) => unknown);
  /** The lowest level this sink gets. */
  readonly level?: Level;
}

/** Print each record with the console method of its level. */
export function consoleSink({ format = "object", level }: ConsoleOptions = {}): Sink {
  const render = typeof format === "function" ? format : FORMATS[format];
  return { level, write: (record) => console[METHODS[record.level]](render(record)) };
}
