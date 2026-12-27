/**
 * Values that change, and state told as a program.
 *
 * A `Ref` holds a value and tells who is listening. An `Fsm` is a program told as its states. Both are boxes
 * that carry data over time, not one-off functions.
 * @module
 */

export * as Fsm from "./fsm.ts";
export * as Ref from "./ref/index.ts";
