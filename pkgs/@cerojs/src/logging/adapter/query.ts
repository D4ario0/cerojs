import type { Level } from "../record.ts";

/** What to write of each query. */
export interface QueryOptions {
  /** Default: `"debug"`. */
  readonly level?: Level;
  /**
   * Log the values of the query too. Default: `false`. They have no names, so `redact` cannot tell a
   * password hash or an address from the rest.
   */
  readonly params?: boolean;
}
