/**
 * A sink that turns the errors you log into Sentry issues.
 *
 * With `Sink.console()` and this sink, one `log.error` call gives a log line and a Sentry issue. Values that
 * `redact` masks stay masked in Sentry. Pass the Sentry SDK that you already use: the sink does not install one.
 * @module
 */

import { isPlainError, takeError, type Level, type LogRecord, type PlainError } from "../record.ts";
import type { Sink } from "../sink.ts";

const LEVELS = {
  trace: "debug",
  debug: "debug",
  info: "info",
  warn: "warning",
  error: "error",
  fatal: "fatal",
} as const;

/** The context that the sink sends with each issue. */
export interface SentryContext {
  level: (typeof LEVELS)[LogRecord["level"]];
  tags: Record<string, string>;
  extra: Record<string, unknown>;
}

/** The part of a Sentry SDK that the sink uses. Pass the SDK module: `import * as Sentry from "@sentry/cloudflare"`. */
export interface SentryClient {
  captureException(error: unknown, context: SentryContext): unknown;
  captureMessage(message: string, context: SentryContext): unknown;
}

/** The options of the Sentry `sink`. */
export interface SentryOptions {
  /** The lowest level that becomes an issue. Default: `"error"`. */
  readonly level?: Level;
}

/**
 * Turn records into Sentry issues. If a field holds an error, the sink captures the first such error as an
 * exception, with its stack and causes. Otherwise it captures the message. The other fields go to `extra`, and
 * the category goes to a tag.
 *
 * The exception is a copy made from the masked record, so values that `redact` masked stay masked. If the
 * original error also reaches the SDK uncaught, Sentry cannot tell that both are the same error.
 *
 * ```ts
 * import * as Sentry from "@sentry/cloudflare";
 * import { sink as sentry } from "cerojs/logging/sink/sentry";
 *
 * Logger.make({ sink: [Sink.console(), sentry(Sentry)] });
 * ```
 */
export function sink(client: SentryClient, { level = "error" }: SentryOptions = {}): Sink {
  return {
    level,
    write({ timestamp, level, category, message, ...fields }) {
      const context: SentryContext = {
        level: LEVELS[level],
        tags: category ? { category: category.join(".") } : {},
        extra: fields,
      };
      const found = takeError(fields);
      if (!found) {
        client.captureMessage(message, context);
        return;
      }
      // Sentry does not read the extra fields of an error, so add them to `extra`.
      context.extra = { log: message, ...found.rest };
      client.captureException(toError(found.error), context);
    },
  };
}

function toError({ name, message, stack, cause }: PlainError): Error {
  const error = new Error(
    message,
    cause === undefined ? undefined : { cause: isPlainError(cause) ? toError(cause) : cause },
  );
  for (const [key, value] of Object.entries({ name, stack })) {
    Object.defineProperty(error, key, { value, writable: true, configurable: true });
  }
  return error;
}
