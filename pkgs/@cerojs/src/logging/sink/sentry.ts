/**
 * The errors of your logger as issues in Sentry.
 *
 * You log an error once, and it is a line in your logs and an issue in Sentry. What `redact` hides stays
 * hidden there too. Pass the SDK you already use: this does not install one.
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

/** What goes with each issue. */
export interface SentryContext {
  level: (typeof LEVELS)[LogRecord["level"]];
  tags: Record<string, string>;
  extra: Record<string, unknown>;
}

/** The part of a Sentry SDK the sink uses. Any of them fits: `import * as Sentry from "@sentry/cloudflare"`. */
export interface SentryClient {
  captureException(error: unknown, context: SentryContext): unknown;
  captureMessage(message: string, context: SentryContext): unknown;
}

/** Which records become issues. */
export interface SentryOptions {
  /** The lowest level that becomes an issue. Default: `"error"`. */
  readonly level?: Level;
}

/**
 * Turn records into Sentry issues. One with an error in a field is captured as an exception, with its
 * stack and causes. The others are captured as a message. The rest of the fields go to `extra`, and the
 * category to a tag.
 *
 * The exception is a copy made from the masked record, so what `redact` hides stays hidden. Sentry cannot
 * tell that it is the same error if you also let it escape to the SDK.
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
      // Sentry does not read an error's own fields, so they go to `extra` too.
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
