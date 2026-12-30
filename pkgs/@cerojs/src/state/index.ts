/**
 * Observable values (`Ref`) and finite state machines (`Fsm`).
 *
 * A `Ref` holds a value and notifies its listeners when the value changes. An `Fsm` defines the states of a process
 * and the moves between states. Both are for data that changes over time.
 * @module
 */

export * as Fsm from "./fsm.ts";
export * as Ref from "./ref/index.ts";
