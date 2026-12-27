/**
 * Helpers for everyday values, one module per type or job.
 *
 * They are the functions that every project has in a `utils.ts`, each with a small mistake of its own. They
 * add what JavaScript lacks and leave out what it already does: there is no `Str.trim`, because there is
 * `text.trim()`.
 * @module
 */

export * as Arr from "./arr.ts";
export * as CheckDigit from "./check-digit.ts";
export * as Idempotent from "./idempotent.ts";
export * as Num from "./num.ts";
export * as Obj from "./obj.ts";
export * as Str from "./str.ts";
