import { hasBrand } from "../_internal/brand.ts";
import { toPlainFields } from "./plain.ts";
import type { Level, LogRecord } from "./record.ts";
import type { Sink } from "./sink.ts";
import { consoleSink } from "./sink/console.ts";

/**
 * The fields you log with a message. Any value works: the logger converts errors, dates, maps and class instances
 * to plain data.
 *
 * - Your own class: the logger reads only the own enumerable fields. It does not run `toJSON` or getters, so a
 *   class with only private fields shows as `{}`. To choose what the class shows, use `Redacted.toLog`.
 * - Bytes: show as their length.
 * - A cycle: becomes `"[Circular]"`.
 * - Nesting: stops at 32 levels, with `"[MaxDepth]"`.
 * - `undefined`: the logger omits it.
 */
export type Fields = Readonly<Record<string, unknown>>;

/** The settings of `Logger.make`. All are optional. */
export interface Settings {
  /**
   * The lowest level that the logger writes. `"none"` writes nothing. Default: `"info"`.
   *
   * An unknown level, such as a typo in an environment variable, also gives `"info"`, with a `console.error`.
   */
  readonly level?: Level | "none";
  /** One sink or a list of sinks. Default: `Sink.console()`. */
  readonly sink?: Sink | readonly Sink[];
  /**
   * A function that keeps the request alive until asynchronous sinks finish sending. On Workers, pass `waitUntil`
   * from `cloudflare:workers`. Without it, you can lose records that are still in transit when the response ends.
   */
  readonly waitUntil?: (sending: Promise<void>) => void;
  /**
   * Keys whose values become `[Redacted]`, at any depth. A string matches a whole key, ignoring case. A `RegExp`
   * matches any part of a key. Only keys count: `redact` does not find a secret inside a message or an error text.
   */
  readonly redact?: readonly (string | RegExp)[];
  /** Fields that the logger adds to every record. */
  readonly fields?: Fields;
  /**
   * Returns fields for the current execution, such as a request id from an `AsyncLocalStorage`. The logger calls it
   * for every record. On Workers, `AsyncLocalStorage` needs the `nodejs_als` or `nodejs_compat` flag.
   *
   * For the same key, `context` wins over `fields`. The fields of `with` and of the log call win over `context`.
   * If `context` throws, the logger writes the record without these fields and reports to `console.error`.
   */
  readonly context?: () => Fields | undefined;
}

/**
 * Writes records. For each field, the logger writes at most 1,000 values and then notes how many are missing.
 * No method throws, and you can call each method without the object: `const { info } = log`.
 */
export interface Logger {
  trace(message: string, fields?: Fields): void;
  debug(message: string, fields?: Fields): void;
  info(message: string, fields?: Fields): void;
  warn(message: string, fields?: Fields): void;
  error(message: string, fields?: Fields): void;
  fatal(message: string, fields?: Fields): void;
  /** Write at a level that you choose at run time. */
  log(level: Level, message: string, fields?: Fields): void;
  /** Whether the logger writes records of `level`. Check it before you compute something expensive to log. */
  isEnabled(level: Level): boolean;
  /** A new logger that adds `fields` to every record. */
  with(fields: Fields): Logger;
  /** A new logger with `name` added to `category`. */
  child(name: string): Logger;
  /**
   * A callback for `tapError` that logs the failure under `error`. `level` defaults to `"warn"`:
   * `result.tapError(log.failure("Lookup failed"))`.
   */
  failure(message: string, level?: Level): (error: unknown) => void;
}

const RANKS = { trace: 0, debug: 1, info: 2, warn: 3, error: 4, fatal: 5, none: 6 };
const RESERVED = new Set(["timestamp", "level", "category", "message"]);

interface Config {
  readonly minimum: number;
  readonly sinks: readonly Sink[];
  readonly isSecret: (key: string) => boolean;
  readonly fields: Fields | undefined;
  readonly context: () => Fields | undefined;
  readonly waitUntil: ((sending: Promise<void>) => void) | undefined;
  /** The sinks and callbacks that currently fail. The logger reports each one once, until it works again. */
  readonly reported: Set<unknown>;
}

function make(settings: Settings = {}): Logger {
  const {
    level: asked = "info",
    sink = consoleSink(),
    redact = [],
    fields,
    context = () => undefined,
    waitUntil,
  } = settings;
  const sinks = "write" in sink ? [sink] : [...sink];
  const level = known(asked, "info");
  for (const sink of sinks) known(sink.level ?? "trace", "trace");
  return build(
    {
      // The logger builds no record for a level that no sink accepts.
      minimum: Math.max(RANKS[level], Math.min(...sinks.map(rankOf))),
      sinks,
      isSecret: secretKeys(redact),
      fields,
      context,
      waitUntil,
      reported: new Set(),
    },
    [],
    {},
  );
}

/** The rank of the lowest level of a sink. An unknown level counts as `trace`. */
const rankOf = ({ level = "trace" }: Sink): number =>
  Object.hasOwn(RANKS, level) ? RANKS[level] : RANKS.trace;

function known<L extends Level | "none">(level: L, otherwise: L): L {
  if (Object.hasOwn(RANKS, level)) return level;
  console.error(`[cerojs/logging] Unknown level ${String(level)}. Using ${otherwise}.`);
  return otherwise;
}

function secretKeys(redact: readonly (string | RegExp)[]): (key: string) => boolean {
  const names = new Set(
    redact.filter((item) => typeof item === "string").map((name) => name.toLowerCase()),
  );
  const patterns = redact.filter((item) => typeof item !== "string");
  // `search` ignores the position a /g or /y pattern remembers between calls.
  return (key) =>
    names.has(key.toLowerCase()) || patterns.some((pattern) => key.search(pattern) !== -1);
}

function build(config: Config, category: readonly string[], bound: Fields): Logger {
  const isEnabled = (level: Level) => RANKS[level] >= config.minimum;

  function log(level: Level, message: string, fields?: Fields): void {
    if (!isEnabled(level)) return;
    const head = {
      timestamp: new Date().toISOString(),
      level,
      ...(category.length > 0 && { category }),
      message,
    };
    let record: LogRecord = head;
    try {
      const all = toPlainFields(
        { ...config.fields, ...readContext(config), ...bound, ...fields },
        config.isSecret,
      );
      record = {
        ...head,
        ...Object.fromEntries(
          Object.entries(all).map(([key, value]) => [
            RESERVED.has(key) ? `fields.${key}` : key,
            value,
          ]),
        ),
      };
    } catch (cause) {
      // The fields could not be checked for secrets, so none are written.
      report(config, toPlainFields, "Reading the fields", cause);
    }
    for (const sink of config.sinks) {
      if (RANKS[level] >= rankOf(sink)) deliver(config, sink, record);
    }
  }

  const at = (level: Level) => (message: string, fields?: Fields) => log(level, message, fields);
  return {
    trace: at("trace"),
    debug: at("debug"),
    info: at("info"),
    warn: at("warn"),
    error: at("error"),
    fatal: at("fatal"),
    log,
    isEnabled,
    with: (fields) => build(config, category, { ...bound, ...fields }),
    child: (name) => build(config, [...category, name], bound),
    failure:
      (message, level = "warn") =>
      (error) =>
        log(level, message, { error }),
  };
}

function readContext(config: Config): Fields | undefined {
  try {
    const fields = config.context();
    config.reported.delete(config.context);
    return fields;
  } catch (cause) {
    report(config, config.context, "The context callback", cause);
    return undefined;
  }
}

function deliver(config: Config, sink: Sink, record: LogRecord): void {
  const failed = (cause: unknown) => report(config, sink, "A sink", cause);
  const check = (outcome: unknown) => {
    if (hasBrand(outcome, "Result") && !(outcome as { ok: boolean }).ok)
      failed((outcome as { error?: unknown }).error);
    else config.reported.delete(sink);
  };
  try {
    const outcome = sink.write(record);
    if (typeof (outcome as PromiseLike<unknown> | undefined)?.then !== "function")
      return check(outcome);
    const sending = Promise.resolve(outcome).then(check).catch(failed);
    keepAlive(config, sending);
  } catch (cause) {
    failed(cause);
  }
}

function keepAlive(config: Config, sending: Promise<void>): void {
  try {
    config.waitUntil?.(sending);
  } catch (cause) {
    report(config, config.waitUntil, "waitUntil", cause); // such as outside a request
  }
}

function report(config: Config, source: unknown, what: string, cause: unknown): void {
  // Marked first, so a console that logs through this logger cannot loop.
  if (config.reported.has(source)) return;
  config.reported.add(source);
  try {
    // The stack only: other fields of the error were not checked for secrets.
    const detail = cause instanceof Error ? (cause.stack ?? cause.message) : String(cause);
    console.error(
      `[cerojs/logging] ${what} failed. It is not reported again until it works.\n${detail}`,
    );
  } catch {
    // Nowhere left to report to.
  }
}

/**
 * Make the logger of the app once, in a module that the other modules import.
 *
 * @example
 * ```ts
 * import { Logger } from "cerojs/logging";
 *
 * export const log = Logger.make({ level: "debug", redact: ["password", /token$/i] });
 * log.info("Signed in", { user: "ada", password: "hunter2" });
 * // { timestamp: "2026-…", level: "info", message: "Signed in", user: "ada", password: "[Redacted]" }
 *
 * // In a test
 * const lines: LogRecord[] = [];
 * const testLog = Logger.make({ sink: { write: record => lines.push(record) } });
 * ```
 */
export const Logger: { make(settings?: Settings): Logger } = { make };
