/**
 * A program told as its states: an order, a payment, a scanner.
 *
 * How does an order get paid twice, or shipped after it expired? Usually because one of the places that change
 * `order.status` forgot an `if`. Here you write the states once, with what each one accepts, and anything else
 * is a `TransitionError`.
 *
 * Each state is a `TaggedClass` with its own data. Its row has a move for each event it accepts, and `run`,
 * what the program does while it is there. What a `run` needs comes from the function around the machine.
 *
 * The machine holds no state. `bind` keeps it in a `Store`: a `Ref` in a page, or the storage of a Durable
 * Object. `next` and `run` do one step without saving, for a database.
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

/** The state does not accept this event. */
export class TransitionError
  extends /* @__PURE__ */ TaggedError("TransitionError")<{
    message: string;
    /** The tag of the state it was in. */
    from: string;
    event: string;
  }> {}

/**
 * What was saved is not a state of the machine: there is nothing yet, or it is of a class you removed. A state
 * that you renamed or removed can still be in storage.
 */
export class UnknownState
  extends /* @__PURE__ */ TaggedError("UnknownState")<{
    message: string;
    /** The `_tag` it has, if any. */
    tag: string | undefined;
    /** What the class of the state threw, when it refused the data. */
    cause?: unknown;
  }> {}

/** The store threw, such as storage that is full or text that is not JSON. What it threw is in `cause`. */
export class StoreError
  extends /* @__PURE__ */ TaggedError("StoreError")<{
    message: string;
    operation: "get" | "set" | "delete";
    cause: unknown;
  }> {}

/** A `run` threw, or its promise was rejected. The state stayed as it was. What it threw is in `cause`. */
export class RunFailed
  extends /* @__PURE__ */ TaggedError("RunFailed")<{
    message: string;
    /** The tag of the state. */
    state: string;
    cause: unknown;
  }> {}

/**
 * Where a state is kept. A `Ref` is one. It has no promises on purpose: nothing else can run between the
 * read and the write of `send`. With an async database, call `next` and `run` around your own transactions.
 */
export interface Store<S> {
  /** The state, or the plain data of one, which goes through `revive`. */
  readonly get: () => unknown;
  // A property, not a method: TypeScript would accept a `Ref` of only one of the states for a method.
  readonly set: (state: S) => void;
  /** Remove the state, such as a key in storage. With it, the machine has a `delete` too. */
  readonly delete?: () => void;
}

/** What reading and writing the store can fail with. A `Ref` holds states, and always works. */
type StoreFailure<S, From> = From extends { readonly get: () => S; readonly subscribe: unknown }
  ? never
  : UnknownState | StoreError;

type StateClass = { readonly _tag: string; new (...args: any[]): Tagged };

type Move<From, S> = ((state: From, payload: never) => S | Result<S, unknown>) | (new () => S);
type Run<From, S> = (state: From, signal: AbortSignal) => S | void | Promise<S | void>;
/**
 * The index has one signature that fits a move and a `run`. With two, TypeScript infers no type for the
 * parameters. {@link Check} is the strict one.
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

/** Rejects a state that does not exist, a move that is async or gives no state, and a `run` under `"*"`. */
type Check<T, S extends Tagged> = {
  [Tag in keyof T]: Tag extends S["_tag"]
    ? { [K in keyof T[Tag]]: K extends "run" ? unknown : Move<Extract<S, { _tag: Tag }>, S> }
    : Tag extends "*"
      ? { [K in keyof T[Tag]]: K extends "run" ? never : unknown }
      : never;
};

type EventOf<T> = { [Tag in keyof T]: Exclude<keyof T[Tag], "run"> }[keyof T] & string;
/** The moves of an event, from every state that has one. */
type MoveOf<T, K> = { [Tag in keyof T]: K extends keyof T[Tag] ? T[Tag][K] : never }[keyof T];

/** A function of the payload, for each move that takes one. */
type Taker<M> = M extends (...args: infer A) => unknown
  ? A extends readonly [unknown?]
    ? never
    : (payload: A[1 & keyof A]) => void
  : never;
/** The payload has to fit every move of the event. It may be left out when all of them allow that. */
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
/** What the moves of each event can fail with. */
type Failures<T> = { [K in EventOf<T>]: FailureOf<MoveOf<T, K>> };

/** A machine on a {@link Store}. `StoreErrors` is what the store can fail with. */
export interface Bound<
  S,
  Events extends Record<keyof Events, unknown[]>,
  Errors extends Record<keyof Events, unknown>,
  StoreErrors = UnknownState | StoreError,
> {
  /**
   * Read the state, move it, save the new one, and start its `run`. It does not wait for the `run`. Nothing
   * is saved or started after a failure, or when the move gives back the state it got.
   */
  send<K extends keyof Events & string>(
    event: K,
    ...payload: Events[K]
  ): Result<S, TransitionError | Errors[K] | StoreErrors>;
  /**
   * Wait until no `run` is busy, also those of the states it leads to. It fails when the last one threw, or
   * its result could not be saved. The state is then still there for `resume`. Without `settled`, that is an
   * unhandled rejection. On Workers await it, or give it to `waitUntil`.
   */
  settled(): AsyncResult<void, RunFailed | Exclude<StoreErrors, UnknownState>>;
  /**
   * Start the `run` of the saved state, unless it is busy here. `bind` never does: call it after a restart,
   * such as in the alarm of a Durable Object. The `run` may have finished before, so it has to be safe to repeat.
   */
  resume(): Result<void, StoreErrors>;
}

/** What a machine has as well when its store has a `delete`. */
export interface Deletable {
  /** Stop the `run` and remove the saved state, whatever it is. It never happens on its own. */
  delete(): Result<void, StoreError>;
}

/** What {@link define} gives: the rules, without a state. */
export interface Machine<
  S,
  Events extends Record<keyof Events, unknown[]>,
  Errors extends Record<keyof Events, unknown>,
> {
  /** The state after the event. It takes a state or its plain data, saves nothing and starts no `run`. */
  next<K extends keyof Events & string>(
    state: unknown,
    event: K,
    ...payload: Events[K]
  ): Result<S, TransitionError | Errors[K] | UnknownState>;
  /**
   * Do the `run` of a state once, and give the state it leads to, or the same one. It takes a state or its
   * plain data, and saves nothing. Save the result only if the row is still in the state you gave it.
   */
  run(state: unknown): AsyncResult<S, RunFailed | UnknownState>;
  /** Keep the state in a store, and move it with `send`. With a `delete` in the store, you can remove it too. */
  bind<const From extends Store<S>>(
    store: From,
  ): Bound<S, Events, Errors, StoreFailure<S, From>> &
    (From extends { readonly delete: () => void } ? Deletable : unknown);
  /**
   * Make the state again from the plain data that storage gives back. It picks the class by `_tag` and does
   * not check the fields. A state comes back as it is. `bind`, `next` and `run` do this for you.
   */
  revive(data: unknown): Result<S, UnknownState>;
}

/**
 * Define a machine: the classes of the states, and a row for each state that does something. A state without a
 * row accepts only the moves under `"*"`.
 *
 * - A move has the name of its event. It gets the state and the payload, and returns the next state or a
 *   `Result`. Give the payload a type, which `send` then asks for. For a state without data, the class itself is
 *   enough. Keep side effects out of it. Moves under `"*"` work from every state that has none of its own for
 *   that event.
 * - `run` is the work of a state, started after a move into it is saved. It returns the state that follows, or
 *   nothing to stay. A failure has to lead to a state. When the state changes first, `signal` aborts and the
 *   result is dropped. No event can be called `run`.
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
  const C extends readonly StateClass[],
  const T extends Table<InstanceType<C[number]>>,
>(
  states: C,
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
type RuntimeTable = Record<string, Record<string, AnyMove | StateClass> & { run?: AnyRun }>;

function make(states: readonly StateClass[], table: RuntimeTable) {
  const isState = (move: AnyMove | StateClass): move is StateClass =>
    states.includes(move as StateClass);

  function move(state: Tagged, event: string, payload: unknown): Result<Tagged, unknown> {
    const from = state._tag;
    const row = [table[from], table["*"]].find((moves) => moves && Object.hasOwn(moves, event));
    const to = event === "run" ? undefined : row?.[event];
    if (!to)
      return TransitionError.fail({ message: `${from} has no move for ${event}`, from, event });
    const next = isState(to) ? new to() : to(state, payload);
    return hasBrand(next, "Result") ? (next as Result<Tagged, unknown>) : Result.ok(next as Tagged);
  }

  function revive(data: unknown): Result<Tagged, UnknownState> {
    const found = (data as Partial<Tagged> | null | undefined)?._tag;
    const tag = typeof found === "string" ? found : undefined;
    const State = states.find(({ _tag }) => _tag === tag);
    if (!State) {
      return UnknownState.fail({
        message: tag === undefined ? "There is no saved state" : `The machine has no state ${tag}`,
        tag,
      });
    }
    if (data instanceof State) return Result.ok(data);
    return Result.try(
      () => new State(data),
      (cause) => UnknownState.make({ message: `The saved data is not a ${tag}`, tag, cause }),
    );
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
      revive(data).flatMap((state) => move(state, event, payload)),
    revive,
    run: (data: unknown) =>
      Result.gen(async function* () {
        const state = yield* revive(data);
        return (yield* caught(() => work(state, new AbortController().signal))) ?? state;
      }),
    bind(store: Store<Tagged>) {
      let busy: AbortController | undefined;
      let running: Promise<void> | undefined;
      let moves = 0;

      // A `Ref` never fails itself, so what its `set` throws is of a listener, and goes on as it is.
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
        // A listener can move it again, and then that state has started already.
        if (own === moves) restart(state);
      }

      function restart(state: Tagged) {
        stop();
        start(state);
      }

      function start(state: Tagged) {
        if (!table[state._tag]?.run) return;
        // Read back, so that it is compared with what the store makes of it, such as text for a date.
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
            revive(read()).flatMap((state) => {
              const result = move(state, event, payload);
              if (result.ok && result.value !== state) enter(result.value);
              return result;
            }),
          ),
        settled: () =>
          caught(async () => {
            for (let seen; seen !== running;) await (seen = running);
          }),
        resume: () => guard(() => (busy ? Result.ok(undefined) : revive(read()).map(start))),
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

/** Use the store. What it throws is a `StoreError`. */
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

/** Turn a `StoreError` that is thrown inside into the failure. */
function guard<T>(body: () => Result<T, unknown>): Result<T, unknown> {
  try {
    return body();
  } catch (error) {
    if (StoreError.is(error)) return Result.error(error);
    throw error;
  }
}

/** The same for a promise, with a `RunFailed` as well. */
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
