/**
 * Helpers for everyday values, one module per type or job.
 *
 * Many projects write these functions again in a `utils.ts`, often with small bugs. These modules add only what
 * JavaScript lacks. For example, there is no `Str.trim`, because JavaScript has `text.trim()`.
 * @module
 */

export * as Arr from "./arr.ts";
export * as CheckDigit from "./check-digit.ts";
export * as Idempotent from "./idempotent.ts";
export * as Num from "./num.ts";
export * as Obj from "./obj.ts";
export * as Str from "./str.ts";
