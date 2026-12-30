/**
 * Send the logs of Better Auth to your `Logger`.
 *
 * A failed sign-in then has the same record format as your other logs, with the request fields from `context`
 * and your `redact`. Without the adapter, Better Auth prints its own text to the console.
 * @module
 */

import type { Logger } from "../logger.ts";

type BetterAuthLevel = "debug" | "info" | "warn" | "error";

/**
 * The `logger` option of Better Auth. It passes on every level, so the `level` of your `Logger` decides what to
 * write. The first `Error` among the arguments goes to the `error` field, and the other arguments go to `args`.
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
