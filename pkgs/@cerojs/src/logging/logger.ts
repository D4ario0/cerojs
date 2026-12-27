import { hasBrand } from "../_internal/brand.ts";
import { toPlainFields } from "./plain.ts";
import type { Level, LogRecord } from "./record.ts";
import type { Sink } from "./sink.ts";
import { consoleSink } from "./sink/console.ts";

/** What you log next to the message. Any value works: errors, dates, maps and classes become plain data. */
export type Fields = Readonly<Record<string, unknown>>;

/** How the logger of the app works. All of it is optional. */
export interface Settings {
  /**
   * The lowest level written. Default: `"info"`, also for one that does not exist, such as a typo in a variable of
   * the environment. The console says so.
   */
  readonly level?: Level | "none";
  /** Where to write, one or many. Default: `Sink.console()`. */
  readonly sink?: Sink | readonly Sink[];
  /**
   * Keeps the request alive until the sinks have sent their records. On Workers pass `waitUntil` from
   * `cloudflare:workers`. Without it, what is still being sent when the response ends can be lost.
   */
  readonly waitUntil?: (sending: Promise<void>) => void;
  /**
   * Keys whose value becomes `[Redacted]`, at any depth. A string is the whole key in any case, a pattern
   * matches part of it. It works by key only: a secret inside a message or an error's text is not found.
   */
  readonly redact?: readonly (string | RegExp)[];
  /** Fields for every record. */
  readonly fields?: Fields;
  /**
   * Fields for the code that is running, read for every record, such as a request id kept in an
   * `AsyncLocalStorage`, which on Workers needs the `nodejs_als` or `nodejs_compat` flag. They win over `fields`, and lose to those of `with` and of the call.
   */
  readonly context?: () => Fields | undefined;
}

/**
 * Writes records. A field is cut after 1,000 values, and says how many are missing. No method throws, and each one works on its own:
 * `const { info } = log`.
 */
export interface Logger {
  trace(message: string, fields?: Fields): void;
  debug(message: string, fields?: Fields): void;
  info(message: string, fields?: Fields): void;
  warn(message: string, fields?: Fields): void;
  error(message: string, fields?: Fields): void;
  fatal(message: string, fields?: Fields): void;
  /** Write at a level that is only known when it runs. */
  log(level: Level, message: string, fields?: Fields): void;
  /** Whether a level is written. Ask before working out something expensive to log. */
  isEnabled(level: Level): boolean;
  /** This logger with more fields on every record. */
  with(fields: Fields): Logger;
  /** This logger with a name added to `category`. */
  child(name: string): Logger;
  /**
   * A callback for `tapError` that logs the failure under `error`, at `"warn"` unless you say otherwise:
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
  /** What is failing now. Each is reported once, until it works again. */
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
      // Nothing is worked out for a level that no sink takes.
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

/** The lowest level that a sink takes: all of them for one that does not exist. */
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
 * Make the app's logger, once, in a module the others import.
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
