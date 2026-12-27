/** For functions that use what the platform has, and have their own way of doing the same. */
export interface NativeOptions {
  /**
   * `true` uses the platform's version where it has one, and `false` always uses ours. The result is the
   * same. Left out, it is the platform's, except where that was slower when we measured it.
   */
  readonly native?: boolean;
}

/**
 * `node:crypto` where there is one: Node, Bun, Deno, and Workers with `nodejs_compat`. It is not imported,
 * so bundlers for the browser have nothing to resolve.
 */
export const nodeCrypto = <T>(): Partial<T> | undefined =>
  (
    globalThis as { process?: { getBuiltinModule?: (id: string) => Partial<T> | undefined } }
  ).process?.getBuiltinModule?.("node:crypto");
