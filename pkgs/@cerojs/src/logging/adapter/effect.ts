/**
 * What Effect logs, in your logger.
 *
 * For an app that has both, or that is moving from one to the other: the lines of `Effect.log` come out with
 * the same shape, the same sinks and the same `redact` as the rest.
 * @module
 */

import { isError } from "../../_internal/errors.ts";
import type { Fields, Logger } from "../logger.ts";

/** The part of what Effect gives a logger that the adapter uses. */
export interface EffectLogOptions {
  readonly message: unknown;
  readonly logLevel: string;
  /** From the `Clock` of Effect, as the start of a span is. */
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

/** The modules of your own copy of Effect: `import { Logger, References } from "effect"`. */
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
 * A logger for Effect 4, to give to its `Logger.layer`. Annotations become fields, spans go to `spans` in
 * milliseconds, and the failure of a cause goes to `error`. If it has more than one, the others go to
 * `otherErrors`. What else you pass to `Effect.log` goes to `args`.
 *
 * Effect drops what is below its own `References.MinimumLogLevel`, `Info` by default, before it gets here.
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
