/**
 * What Better Auth logs, in your logger.
 *
 * So a failed sign-in is a line like the others, with the fields of its request and your `redact`, instead of
 * text that goes to the console on its own.
 * @module
 */

import type { Logger } from "../logger.ts";

type BetterAuthLevel = "debug" | "info" | "warn" | "error";

/**
 * The `logger` of Better Auth. It passes everything on, so the level of your logger decides. An error among
 * the arguments goes to `error`, and the others to `args`.
 *
 * ```ts
 * betterAuth({ logger: logger(log.child("auth")) });
 * ```
 */
export function logger(log: Logger): {
  level: "debug";
  log(level: BetterAuthLevel, message: string, ...args: unknown[]): void;
} {
  return {
    level: "debug",
    log(level, message, ...args) {
      const error = args.find((arg) => arg instanceof Error);
      const others = args.filter((arg) => arg !== error);
      // Better Auth logs some errors with an empty message.
      log.log(level, message || "Better Auth", {
        error,
        args: others.length > 0 ? others : undefined,
      });
    },
  };
}
