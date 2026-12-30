import type { Level } from "../record.ts";

/** The options of the query adapters for Drizzle and Kysely. */
export interface QueryOptions {
  /** The level of the query records. Default: `"debug"`. */
  readonly level?: Level;
  /**
   * Whether to log the query values. Default: `false`. Values have no names, so `redact` cannot tell a password hash
   * or an address from other values.
   */
  readonly params?: boolean;
}
