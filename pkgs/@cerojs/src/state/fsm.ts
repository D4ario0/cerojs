/**
 * A finite state machine for a process with states, such as an order, a payment or a scanner.
 *
 * An order can be paid twice, or shipped after it expired, when code that changes `order.status` misses an `if`.
 * With `Fsm.define` you write each state once, with the events that it accepts. Any other event is a
 * `TransitionError`.
 *
 * Each state is a `TaggedClass` with its own data. The table has a row for a state. The row has a move for each
 * accepted event, and optionally `run`: the work of the program in that state. A `run` gets its dependencies from
 * the function that wraps `define`.
 *
 * The machine holds no state. `bind` keeps the state in a `Store`, such as a `Ref` in a page or Durable Object
 * storage. For a database, `next` and `run` do one step without saving.
 *
 * @example
 * ```ts
 * import { Result, TaggedClass, TaggedError } from "cerojs";
 * import { Fsm } from "cerojs/state";
 *
 * class Pending extends TaggedClass("Pending")<{ id: string; total: number }> {}
 * class Paid extends TaggedClass("Paid")<{ id: string }> {}
 * class Fulfilled extends TaggedClass("Fulfilled")<{ id: string }> {}
 * class NeedsReview extends TaggedClass("NeedsReview")<{ id: string }> {}
 * class Expired extends TaggedClass("Expired") {}
 * class AmountMismatch extends TaggedError("AmountMismatch")<{ expected: number }> {}
 *
 * const checkout = (fulfill: (id: string) => Promise<boolean>) =>
 *   Fsm.define([Pending, Paid, Fulfilled, NeedsReview, Expired], {
 *     Pending: {
 *       confirm: ({ id, total }, amount: number) =>
 *         amount === total ? Paid.make({ id }) : AmountMismatch.fail({ expected: total }),
 *       expire: Expired,
 *     },
 *     Paid: {
 *       run: async ({ id }) => ((await fulfill(id)) ? Fulfilled.make({ id }) : NeedsReview.make({ id })),
 *     },
 *   });
 *
 * const live = checkout(fulfill).bind(store);
 * live.send("confirm", 500); // Ok(Paid), or an AmountMismatch, or a TransitionError
 * yield* live.settled(); // now Fulfilled or NeedsReview, or a RunFailed
 * ```
 * @module
 */

import { hasBrand } from "../_internal/brand.ts";
import type { Tagged } from "../_internal/match.ts";
import { Result, type AsyncResult } from "../result.ts";
import { TaggedError } from "../tagged-error.ts";
import {
  TaggedUnion,
  type OwnConstructor,
  type UnknownVariant,
  type VariantClass,
} from "../tagged-union.ts";

/** The current state does not accept the event. */
export class TransitionError
  extends /* @__PURE__ */ TaggedError("TransitionError")<{
    message: string;
    /** The tag of the current state. */
    from: string;
    event: string;
  }> {}

/** A store method threw, such as for full storage or invalid JSON. The thrown value is in `cause`. */
export class StoreError
  extends /* @__PURE__ */ TaggedError("StoreError")<{
    message: string;
    operation: "get" | "set" | "delete";
    cause: unknown;
  }> {}

/** A `run` threw, or its promise rejected. The state did not change. The thrown value is in `cause`. */
export class RunFailed
  extends /* @__PURE__ */ TaggedError("RunFailed")<{
    message: string;
    /** The tag of the state whose `run` failed. */
    state: string;
    cause: unknown;
  }> {}

/**
 * A place that keeps the state. A `Ref` is a `Store`. The methods are synchronous on purpose, so no other code runs
 * between the read and the write of `send`. With an async database, call `next` and `run` inside your own
 * transactions.
 */
export interface Store<S> {
  /** Return the saved state or its plain data. The machine passes the value through `from`. */
  readonly get: () => unknown;
  // A property, not a method: TypeScript would accept a `Ref` of only one of the states for a method.
  readonly set: (state: S) => void;
  /** Remove the state, such as a key in storage. When the store has `delete`, the bound machine has it too. */
  readonly delete?: () => void;
}

/** The failures of store access. A `Ref` of states cannot fail. */
type StoreFailure<S, From> = From extends { readonly get: () => S; readonly subscribe: unknown }
  ? never
  : UnknownVariant | StoreError;

type Move<From, S> = ((state: From, payload: never) => S | Result<S, unknown>) | (new () => S);
type Run<From, S> = (state: From, signal: AbortSignal) => S | void | Promise<S | void>;
/**
 * The index has one signature that fits a move and a `run`. With two signatures, TypeScript infers no type for the
 * parameters. {@link Check} applies the strict rules.
 */
type Row<From, S> = { readonly run?: Run<From, S> } & {
  readonly [event: string]:
    | ((state: From, payload: never) => S | Result<S, unknown> | void | Promise<S | void>)
    | (new () => S)
    | undefined;
};
type Table<S extends Tagged> = {
  readonly [Tag in S["_tag"]]?: Row<Extract<S, { _tag: Tag }>, S>;
} & { readonly "*"?: { readonly [event: string]: Move<S, S> } };

/** Rejects unknown states, async moves, moves that return no state, and a `run` under `"*"`. */
type Check<T, S extends Tagged> = {
  [Tag in keyof T]: Tag extends S["_tag"]
    ? { [K in keyof T[Tag]]: K extends "run" ? unknown : Move<Extract<S, { _tag: Tag }>, S> }
    : Tag extends "*"
      ? { [K in keyof T[Tag]]: K extends "run" ? never : unknown }
      : never;
};

type EventOf<T> = { [Tag in keyof T]: Exclude<keyof T[Tag], "run"> }[keyof T] & string;
/** The moves for one event, from all states that accept the event. */
type MoveOf<T, K> = { [Tag in keyof T]: K extends keyof T[Tag] ? T[Tag][K] : never }[keyof T];

/** A function of the payload type, for each move that has a payload parameter. */
type Taker<M> = M extends (...args: infer A) => unknown
  ? A extends readonly [unknown?]
    ? never
    : (payload: A[1 & keyof A]) => void
  : never;
/** The payload must fit every move of the event. It is optional when it is optional in every move. */
type PayloadOf<M> = [Taker<M>] extends [never]
  ? []
  : Taker<M> extends (payload: infer P) => void
    ? undefined extends P
      ? [payload?: P]
      : [payload: P]
    : never;
type Payloads<T> = { [K in EventOf<T>]: PayloadOf<MoveOf<T, K>> };

type FailureOf<M> = M extends (...args: never[]) => infer R
  ? R extends { readonly ok: false; readonly error: infer E }
    ? E
    : never
  : never;
/** The errors of the moves of each event. */
type Failures<T> = { [K in EventOf<T>]: FailureOf<MoveOf<T, K>> };

/** A machine bound to a {@link Store}. `StoreErrors` is the error type of store access. */
export interface Bound<
  S,
  Events extends Record<keyof Events, unknown[]>,
  Errors extends Record<keyof Events, unknown>,
  StoreErrors = UnknownVariant | StoreError,
> {
  /**
   * Read the state, apply the move, save the new state, and start its `run`. `send` does not wait for the `run`.
   * After a failure, or when the move returns the same object that it received, `send` saves and starts nothing.
   *
   * `send` fails with `TransitionError` or with the error of the move. With a store that is not a `Ref`, it can also
   * fail with `StoreError`, or with `UnknownVariant` for saved data that matches no state. `send` does not catch
   * exceptions from a move.
   */
  send<K extends keyof Events & string>(
    event: K,
    ...payload: Events[K]
  ): Result<S, TransitionError | Errors[K] | StoreErrors>;
  /**
   * Wait until no `run` is running, including the `run` of each following state. `settled` fails when the last
   * `run` threw, or when the machine could not save its result. The saved state stays, so you can call `resume`.
   * If you never call `settled`, such a failure is an unhandled rejection. On Workers, await `settled` or pass it
   * to `waitUntil`.
   */
  settled(): AsyncResult<void, RunFailed | Exclude<StoreErrors, UnknownVariant>>;
  /**
   * Start the `run` of the saved state, unless a `run` is already running in this machine. `bind` does not start a
   * `run`, so call `resume` after a restart, such as in a Durable Object alarm. The `run` may have done its work
   * before the restart, so it must be safe to repeat.
   */
  resume(): Result<void, StoreErrors>;
}

/** The extra method of a bound machine whose store has `delete`. */
export interface Deletable {
  /** Remove the saved state, in any state, and abort the running `run`. The machine never calls this itself. */
  delete(): Result<void, StoreError>;
}

/** The machine that {@link define} returns: the rules, without a current state. */
export interface Machine<
  S,
  Events extends Record<keyof Events, unknown[]>,
  Errors extends Record<keyof Events, unknown>,
> {
  /**
   * The state after the event. `next` takes a state or its plain data, saves nothing and starts no `run`. It fails
   * with `TransitionError`, with the error of the move, or with `UnknownVariant` for data that matches no state.
   */
  next<K extends keyof Events & string>(
    state: unknown,
    event: K,
    ...payload: Events[K]
  ): Result<S, TransitionError | Errors[K] | UnknownVariant>;
  /**
   * Execute the `run` of a state once, and give the returned state, or the input state if `run` returns nothing.
   * The method takes a state or its plain data, and saves nothing. Save the result only if the database row still
   * holds the input state. A `run` that throws is a `RunFailed`. Data that matches no state is an `UnknownVariant`.
   */
  run(state: unknown): AsyncResult<S, RunFailed | UnknownVariant>;
  /** Keep the state in a store, and change it with `send`. If the store has `delete`, so does the result. */
  bind<const From extends Store<S>>(
    store: From,
  ): Bound<S, Events, Errors, StoreFailure<S, From>> &
    (From extends { readonly delete: () => void } ? Deletable : unknown);
  /**
   * Rebuild a state from the plain data that storage returns. `from` picks the class by `_tag` and does not check
   * the fields. A state instance returns unchanged. `bind`, `next` and `run` call `from` for you.
   */
  from(data: unknown): Result<S, UnknownVariant>;
}

/**
 * Define a machine from the state classes and a table with a row for each state that has moves or a `run`. A state
 * without a row accepts only the moves under `"*"`. Each class must keep the constructor of `TaggedClass`, because
 * `from` calls it with the saved data.
 *
 * - A move has the name of its event. It gets the current state and the payload, and returns the next state or a
 *   `Result`. Give the payload parameter a type, and `send` then requires that type. If the next state has no data,
 *   the move can be the class itself. Keep side effects out of moves.
 * - Moves under `"*"` apply to every state whose row has no move for that event.
 * - `run` is the work of a state. It starts after `send` saves a move into the state. It returns the next state, or
 *   nothing to stay. Handle a failure inside `run` by returning a state. If the state changes before `run`
 *   finishes, `signal` aborts and the machine drops the result of `run`.
 * - No event can be named `run`.
 *
 * @example
 * ```ts
 * const upload = (put: (file: string, signal: AbortSignal) => Promise<string>) =>
 *   Fsm.define([Idle, Uploading, Done], {
 *     Idle: { start: (_, file: string) => Uploading.make({ file }) },
 *     Uploading: { run: async ({ file }, signal) => Done.make({ url: await put(file, signal) }) },
 *     "*": { cancel: Idle },
 *   });
 * ```
 */
export function define<
  const C extends readonly VariantClass[],
  const T extends Table<InstanceType<C[number]>>,
>(
  states: C & ([OwnConstructor<C[number]>] extends [never] ? unknown : never),
  table: T & Check<T, InstanceType<C[number]>>,
): Machine<InstanceType<C[number]>, Payloads<T>, Failures<T>> {
  return make(states, table as unknown as RuntimeTable) as unknown as Machine<
    InstanceType<C[number]>,
    Payloads<T>,
    Failures<T>
  >;
}

type AnyMove = (state: Tagged, payload: unknown) => Tagged | Result<Tagged, unknown>;
type AnyRun = (state: Tagged, signal: AbortSignal) => Tagged | void | Promise<Tagged | void>;
type RuntimeTable = Record<string, Record<string, AnyMove | VariantClass> & { run?: AnyRun }>;

function make(states: readonly VariantClass[], table: RuntimeTable) {
  const union = TaggedUnion(states);
  const isState = (move: AnyMove | VariantClass): move is VariantClass =>
    states.includes(move as VariantClass);

  function move(state: Tagged, event: string, payload: unknown): Result<Tagged, unknown> {
    const from = state._tag;
    const row = [table[from], table["*"]].find((moves) => moves && Object.hasOwn(moves, event));
    const to = event === "run" ? undefined : row?.[event];
    if (!to)
      return TransitionError.fail({ message: `${from} has no move for ${event}`, from, event });
    const next = isState(to) ? new to() : to(state, payload);
    return hasBrand(next, "Result") ? (next as Result<Tagged, unknown>) : Result.ok(next as Tagged);
  }

  async function work(state: Tagged, signal: AbortSignal): Promise<Tagged | void> {
    try {
      return await table[state._tag]?.run?.(state, signal);
    } catch (cause) {
      throw RunFailed.make({
        message: `The run of ${state._tag} failed`,
        state: state._tag,
        cause,
      });
    }
  }

  return {
    next: (data: unknown, event: string, payload?: unknown) =>
      union.from(data).flatMap((state) => move(state, event, payload)),
    from: union.from,
    run: (data: unknown) =>
      Result.gen(async function* () {
        const state = yield* union.from(data);
        return (yield* caught(() => work(state, new AbortController().signal))) ?? state;
      }),
    bind(store: Store<Tagged>) {
      let busy: AbortController | undefined;
      let running: Promise<void> | undefined;
      let moves = 0;

      // A `Ref` never fails itself. So an exception from `Ref.set` comes from a listener, and propagates unchanged.
      const isRef = "subscribe" in store;
      const read = () => access("get", () => store.get());

      function stop() {
        busy?.abort();
        busy = undefined;
      }

      function enter(state: Tagged) {
        const own = ++moves;
        try {
          if (isRef) store.set(state);
          else access("set", () => store.set(state));
        } catch (error) {
          // A listener threw, after the state was saved. Otherwise nothing changed, and the old run goes on.
          if (isRef && own === moves && store.get() === state) restart(state);
          throw error;
        }
        // A listener can change the state again, and then the newer state has started already.
        if (own === moves) restart(state);
      }

      function restart(state: Tagged) {
        stop();
        start(state);
      }

      function start(state: Tagged) {
        if (!table[state._tag]?.run) return;
        // Read the state back, to compare later with the stored form, such as text for a date.
        const saved = read();
        const own = (busy = new AbortController());
        const steps = async () => {
          try {
            const to = await work(state, own.signal);
            if (busy !== own) return;
            busy = undefined;
            // Someone else can have written to the store, such as a second machine on the same row.
            if (to && to !== state && same(read(), saved)) enter(to);
          } catch (error) {
            if (own.signal.aborted) return; // often the abort itself
            if (busy === own) busy = undefined;
            throw error;
          }
        };
        running = new Promise((resolve, reject) => {
          own.signal.addEventListener("abort", () => resolve());
          steps().then(resolve, reject);
        });
      }

      return {
        send: (event: string, payload?: unknown) =>
          guard(() =>
            union.from(read()).flatMap((state) => {
              const result = move(state, event, payload);
              if (result.ok && result.value !== state) enter(result.value);
              return result;
            }),
          ),
        settled: () =>
          caught(async () => {
            for (let seen; seen !== running;) await (seen = running);
          }),
        resume: () => guard(() => (busy ? Result.ok(undefined) : union.from(read()).map(start))),
        ...(store.delete && {
          delete: () =>
            guard(() => {
              access("delete", () => store.delete!());
              stop();
              return Result.ok(undefined);
            }),
        }),
      };
    },
  };
}

/** Call a store method. An exception from the method becomes a `StoreError`. */
function access<T>(operation: "get" | "set" | "delete", call: () => T): T {
  try {
    return call();
  } catch (cause) {
    throw StoreError.make({
      message: `The store failed to ${operation} the state`,
      operation,
      cause,
    });
  }
}

/** Turn a `StoreError` thrown by `body` into a failed result. */
function guard<T>(body: () => Result<T, unknown>): Result<T, unknown> {
  try {
    return body();
  } catch (error) {
    if (StoreError.is(error)) return Result.error(error);
    throw error;
  }
}

/** The async form of `guard`, which also turns a thrown `RunFailed` into a failed result. */
const caught = <T>(body: () => Promise<T>): AsyncResult<T, unknown> =>
  Result.gen(async function* () {
    try {
      return await body();
    } catch (error) {
      if (StoreError.is(error) || RunFailed.is(error)) return yield* Result.error(error);
      throw error;
    }
  }) as AsyncResult<T, unknown>;

/** Whether two reads of a store gave the same data. */
function same(a: unknown, b: unknown): boolean {
  if (Object.is(a, b)) return true;
  if (typeof a !== "object" || typeof b !== "object" || !a || !b) return false;
  if (a instanceof Date && b instanceof Date) return Object.is(+a, +b);
  const names = Object.keys(a);
  return (
    names.length === Object.keys(b).length &&
    names.every((name) => Object.hasOwn(b, name) && same(a[name as never], b[name as never]))
  );
}
