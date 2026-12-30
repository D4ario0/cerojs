/**
 * Send the logs of Effect to your `Logger`.
 *
 * Use it in an app that has both loggers, or that moves from one to the other. `Effect.log` records then use the
 * same format, sinks and `redact` as your other records.
 * @module
 */

import { isError } from "../../_internal/errors.ts";
import type { Fields, Logger } from "../logger.ts";

/** The part of the Effect logger options that the adapter uses. */
export interface EffectLogOptions {
  readonly message: unknown;
  readonly logLevel: string;
  /** The time of the log call, from the `Clock` of Effect. Span start times use the same clock. */
  readonly date: Date;
  readonly cause: {
    readonly reasons: readonly {
      readonly _tag: string;
      readonly error?: unknown;
      readonly defect?: unknown;
    }[];
  };
  readonly fiber: { getRef(reference: any): any };
}

/** The `Logger` and `References` modules of your copy of Effect: `import { Logger, References } from "effect"`. */
export interface EffectModules<EffectLogger> {
  readonly Logger: { make(log: (options: EffectLogOptions) => void): EffectLogger };
  readonly References: {
    readonly CurrentLogAnnotations: unknown;
    readonly CurrentLogSpans: unknown;
  };
}

const LEVELS = {
  Trace: "trace",
  Debug: "debug",
  Info: "info",
  Warn: "warn",
  Error: "error",
  Fatal: "fatal",
} as const;

/**
 * A logger for Effect 4, to pass to `Logger.layer` of Effect. It maps the input as follows:
 *
 * | From Effect | In the record |
 * | --- | --- |
 * | First argument, if a string | `message` |
 * | Annotations | fields |
 * | Spans | `spans`, in milliseconds |
 * | First failure or defect of the cause | `error` |
 * | Other failures and defects | `otherErrors` |
 * | Interruption | `interrupted: true` |
 * | Other `Effect.log` arguments | `args` |
 *
 * If the cause has no failure or defect, the first error among the arguments goes to `error`.
 *
 * Effect drops records below its own `References.MinimumLogLevel`, `Info` by default, before the adapter gets them.
 *
 * ```ts
 * import { Effect, Logger, References } from "effect";
 *
 * const Logging = Logger.layer([logger(log, { Logger, References })]);
 * program.pipe(Effect.provide(Logging));
 * ```
 */
export function logger<EffectLogger>(
  log: Logger,
  { Logger, References }: EffectModules<EffectLogger>,
): EffectLogger {
  return Logger.make(({ message, logLevel, cause, fiber, date }) => {
    const args: unknown[] = Array.isArray(message) ? [...message] : [message];
    const text = typeof args[0] === "string" ? (args.shift() as string) : undefined;

    const errors = cause.reasons
      .filter((reason) => reason._tag !== "Interrupt")
      .map((reason) => (reason._tag === "Fail" ? reason.error : reason.defect));
    if (errors.length === 0) {
      const at = args.findIndex(isError);
      if (at !== -1) errors.push(...args.splice(at, 1));
    }
    const [error, ...otherErrors] = errors;

    const spans = fiber.getRef(References.CurrentLogSpans) as readonly (readonly [
      label: string,
      start: number,
    ])[];
    log.log(
      LEVELS[logLevel as keyof typeof LEVELS] ?? "info",
      text ?? (isError(error) ? error.message : "Effect.log"),
      {
        ...(fiber.getRef(References.CurrentLogAnnotations) as Fields),
        spans:
          spans.length > 0
            ? Object.fromEntries(spans.map(([label, start]) => [label, date.getTime() - start]))
            : undefined,
        args: args.length > 0 ? args : undefined,
        ...(errors.length > 0 && { error }),
        otherErrors: otherErrors.length > 0 ? otherErrors : undefined,
        interrupted: cause.reasons.some((reason) => reason._tag === "Interrupt") || undefined,
      },
    );
  });
}
