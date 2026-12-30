/**
 * Work with data that arrives over time or does not fit in memory. Examples are a request or response body,
 * a large file, and a long list of requests.
 *
 * `await request.text()` fails when someone uploads 2 GB to a Worker with 128 MB of memory. A `Stream` offers steps
 * such as `map`, `filter` and `chunks`, and holds only the current pieces in memory.
 *
 * The stream handles these cases for you:
 *
 * - a line or a character split between two pieces,
 * - a reader that is slower than the source,
 * - a failure in the middle, and
 * - closing the source when you stop early.
 *
 * @example
 * ```ts
 * import { Json } from "cerojs/encoding";
 * import { Stream } from "cerojs/stream";
 *
 * const count = await Stream.from(request.body)
 *   .decodeText()
 *   .lines()
 *   .map(line => Json.decode(Row, line))
 *   .chunks(100)
 *   .forEach(rows => save(rows)); // Result<void, ReadError | Utf8Error | JsonError | SchemaError | SaveError>
 * ```
 * @module
 */

import { Utf8Error, encode } from "../encoding/utf8.ts";
import { Result, type AsyncResult } from "../result.ts";
import { TaggedError } from "../tagged-error.ts";

/** The input of a stream: an iterable, an async iterable (such as a `ReadableStream` or a `Stream`), or `null`. */
export type Source<T> = AsyncIterable<T> | Iterable<T> | null | undefined;

type ValueOf<R> = Result.InferValue<Awaited<R>>;
type ErrorOf<R> = Result.InferError<Awaited<R>>;
type ItemOf<S> = S extends null | undefined ? never : S extends Source<infer T> ? T : never;

/**
 * The errors of reading a source: the errors of its items, plus `ReadError` for a `ReadableStream`. The type detects
 * a `ReadableStream` by `getReader`, because each runtime declares its own `ReadableStream`.
 */
export type SourceError<S> =
  | ErrorOf<ItemOf<S>>
  | (S extends { getReader(...args: any): unknown } ? ReadError : never);

/** A read of a `ReadableStream` failed, such as for a dropped connection or a stream locked by another reader. */
export class ReadError
  extends /* @__PURE__ */ TaggedError("ReadError")<{
    message: string;
    cause: unknown;
  }> {}

/** Whether `source` is a `ReadableStream`. Its failures come from outside, not from a bug in a generator. */
export const isReadable = (source: unknown): boolean =>
  typeof (source as { getReader?: unknown } | null | undefined)?.getReader === "function";

/** The generators throw this class to end a stream with an expected failure. It never leaves this file. */
class Failure {
  readonly error: unknown;
  constructor(error: unknown) {
    this.error = error;
  }
}

/** The value of a result, or the item itself if it is not a result. A failed result ends the stream. */
function unwrap(item: unknown): any {
  if (!Result.isResult(item)) return item;
  if (!item.ok) throw new Failure(item.error);
  return item.value;
}

/** An invalid count, such as `take(-1)` or `chunks(0)`. The stream fails with this error and reads nothing. */
export class InvalidCount
  extends /* @__PURE__ */ TaggedError("InvalidCount")<{
    count: number;
    message: string;
  }> {}

/**
 * `never` for a valid literal count, as in `chunks(100)`, so no `InvalidCount` appears in the error type. `Zero`
 * sets whether 0 is a valid count.
 */
type CountError<N extends number, Zero extends boolean> = number extends N
  ? InvalidCount
  : `${N}` extends `-${string}` | `${string}.${string}` | `${string}e${string}`
    ? InvalidCount
    : N extends 0
      ? Zero extends true
        ? never
        : InvalidCount
      : never;

/** End the stream if the count is invalid. Call it at the start of a generator. */
function checkCount(name: string, count: number, least: number): void {
  if (Number.isSafeInteger(count) && count >= least) return;
  const message = `${name} must be a safe integer of at least ${least}, got ${count}`;
  throw new Failure(InvalidCount.make({ count, message }));
}

/**
 * A sequence of values that arrive over time, with the errors that can end the sequence.
 *
 * Nothing runs until you read the stream with `toArray`, `forEach`, `reduce`, `first`, `partitionResults`,
 * `toReadable` or `for await`. The stream pulls values from the source on demand. So a slow reader slows the
 * source, and an early stop closes the source.
 *
 * The callbacks of `map`, `tap`, `scan`, `reduce`, `forEach` and `partitionResults` can return a value, a
 * `Result` or a promise of either. The first failure ends the stream, and the read returns that failure.
 * `partitionResults` instead collects the failures of its callback. The stream does not catch exceptions thrown by a
 * callback.
 *
 * Each read starts from the source again. You can read a `ReadableStream`, such as a body, only once. A second
 * read finds the `ReadableStream` empty.
 */
export class Stream<Value, Err = never> {
  readonly #open: () => AsyncGenerator<Value, void, undefined>;

  private constructor(open: () => AsyncGenerator<Value, void, undefined>) {
    this.#open = open;
  }

  /**
   * Read a source. A `null` source, such as `request.body` without a body, is an empty stream. The stream unwraps
   * items that are results, and a failed result ends the stream. A `ReadableStream` that fails during a read, such
   * as after a dropped connection, is a `ReadError`.
   *
   * @param onThrow - Turns an exception of the source into the failure, also for a `ReadableStream` instead of
   *   `ReadError`. Without `onThrow`, an exception from your generator propagates unchanged.
   */
  static from<S extends Source<any>>(source: S): Stream<ValueOf<ItemOf<S>>, SourceError<S>>;
  static from<S extends Source<any>, E>(
    source: S,
    onThrow: (cause: unknown) => E,
  ): Stream<ValueOf<ItemOf<S>>, ErrorOf<ItemOf<S>> | E>;
  static from(source: Source<unknown>, onThrow?: (cause: unknown) => unknown): Stream<any, any> {
    return new Stream(async function* () {
      try {
        for await (const item of source ?? []) yield unwrap(item);
      } catch (cause) {
        if (cause instanceof Failure) throw cause;
        if (onThrow) throw new Failure(onThrow(cause));
        if (!isReadable(source)) throw cause;
        const reason = cause instanceof Error ? cause.message : String(cause);
        throw new Failure(
          ReadError.make({ message: `The stream broke while it was read: ${reason}`, cause }),
        );
      }
    });
  }

  /**
   * Read several sources at once, and yield values in arrival order. The stream requests at most one value at a time
   * from each source. A failure in one source ends the stream and closes the other sources.
   */
  static merge<Sources extends readonly Source<any>[]>(
    ...sources: Sources
  ): Stream<ValueOf<ItemOf<Sources[number]>>, SourceError<Sources[number]>> {
    return new Stream(() => mergeAll(sources.map((source) => Stream.from(source).#open())));
  }

  // -- changing it --------------------------------------------------------------------------------------

  /**
   * Turn each value into another value.
   *
   * @param options - `concurrency` is the number of callback calls that run at the same time, 1 by default. The
   *   output keeps the source order. When the stream ends early, running calls are not cancelled. A `concurrency`
   *   that is not a safe integer of at least 1 is an `InvalidCount`.
   *
   * @example
   * ```ts
   * import { Stream } from "cerojs/stream";
   *
   * const users = await Stream.from(ids).map(id => getUser(id), { concurrency: 6 }).toArray();
   * ```
   */
  map<R, const N extends number = 1>(
    transform: (value: Value, index: number) => R,
    options: { readonly concurrency?: N } = {},
  ): Stream<ValueOf<R>, Err | ErrorOf<R> | CountError<N, false>> {
    const concurrency: number = options.concurrency ?? 1;
    const open = this.#open;
    return new Stream(async function* () {
      checkCount("concurrency", concurrency, 1);
      yield* concurrency === 1
        ? mapInTurn(open(), transform)
        : mapTogether(open(), transform, concurrency);
    });
  }

  /** Keep the values that pass the test. */
  filter<Kept extends Value>(
    test: (value: Value, index: number) => value is Kept,
  ): Stream<Kept, Err>;
  filter(test: (value: Value, index: number) => boolean | Promise<boolean>): Stream<Value, Err>;
  filter(test: (value: Value, index: number) => boolean | Promise<boolean>): Stream<Value, Err> {
    const open = this.#open;
    return new Stream(async function* () {
      let index = 0;
      for await (const value of open()) if (await test(value, index++)) yield value;
    });
  }

  /** Turn each value into a list or stream, and yield the items of each result in order. */
  flatMap<S extends Source<any>>(
    transform: (value: Value, index: number) => S,
  ): Stream<ValueOf<ItemOf<S>>, Err | SourceError<S>> {
    const open = this.#open;
    return new Stream(async function* () {
      let index = 0;
      for await (const value of open()) yield* Stream.from(transform(value, index++)).#open();
    });
  }

  /** Run `action` on each value, wait for it to finish, then pass the value on. A failure ends the stream. */
  tap<R>(action: (value: Value, index: number) => R): Stream<Value, Err | ErrorOf<R>> {
    const open = this.#open;
    return new Stream(async function* () {
      let index = 0;
      for await (const value of open()) {
        unwrap(await action(value, index++));
        yield value;
      }
    });
  }

  /**
   * The first `count` values. The stream then closes the source without reading another value. A `count` that is
   * not a safe integer of at least 0 is an `InvalidCount`.
   */
  take<const N extends number>(count: N): Stream<Value, Err | CountError<N, true>> {
    const open = this.#open;
    return new Stream(async function* () {
      checkCount("count", count, 0);
      if (count === 0) return;
      let left: number = count;
      for await (const value of open()) {
        yield value;
        if (--left === 0) return;
      }
    });
  }

  /** All values after the first `count` values. A `count` that is not a safe integer of at least 0 is an `InvalidCount`. */
  drop<const N extends number>(count: N): Stream<Value, Err | CountError<N, true>> {
    const open = this.#open;
    return new Stream(async function* () {
      checkCount("count", count, 0);
      let index = 0;
      for await (const value of open()) if (index++ >= count) yield value;
    });
  }

  /** Pair each value with its position, from 0: `[index, value]`. After a `filter`, only the kept values count. */
  enumerate(): Stream<[index: number, value: Value], Err> {
    return this.map((value, index) => [index, value]) as Stream<[number, Value], Err>;
  }

  /** Pair each value with the value at the same position in `other`. The stream ends with the shorter input. */
  zip<S extends Source<any>>(other: S): Stream<[Value, ValueOf<ItemOf<S>>], Err | SourceError<S>> {
    const open = this.#open;
    return new Stream(async function* () {
      const others = Stream.from(other).#open();
      try {
        for await (const value of open()) {
          const next = await others.next();
          if (next.done) return;
          yield [value, next.value] as [Value, ValueOf<ItemOf<S>>];
        }
      } finally {
        await others.return();
      }
    });
  }

  /** Like `reduce`, but yield each step: `scan((total, n) => total + n, 0)` turns 1, 2, 3 into 1, 3, 6. */
  scan<Total, R>(
    combine: (
      total: Total,
      value: Value,
      index: number,
    ) => R & (ValueOf<R> extends Total ? unknown : never),
    initial: Total,
  ): Stream<Total, Err | ErrorOf<R>> {
    const open = this.#open;
    return new Stream(async function* () {
      let total = initial;
      let index = 0;
      for await (const value of open())
        yield (total = unwrap(await combine(total, value, index++)));
    });
  }

  /**
   * Group values into arrays of `size`, to work in batches. The last array can be shorter. A `size` that is not a
   * safe integer of at least 1 is an `InvalidCount`.
   */
  chunks<const N extends number>(size: N): Stream<Value[], Err | CountError<N, false>> {
    const open = this.#open;
    return new Stream(async function* () {
      checkCount("size", size, 1);
      let chunk: Value[] = [];
      for await (const value of open()) {
        chunk.push(value);
        if (chunk.length < size) continue;
        yield chunk;
        chunk = [];
      }
      if (chunk.length > 0) yield chunk;
    });
  }

  // -- text ---------------------------------------------------------------------------------------------

  /**
   * Decode bytes as UTF-8, including characters cut in two between pieces. Malformed text ends the
   * stream with a `Utf8Error`. The decoder drops a leading byte order mark.
   */
  decodeText(this: Stream<Uint8Array, Err>): Stream<string, Err | Utf8Error> {
    const open = this.#open;
    return new Stream(async function* () {
      const decoder = new TextDecoder("utf-8", { fatal: true });
      const decode = (bytes?: Uint8Array): string =>
        unwrap(
          Result.try(
            () => decoder.decode(bytes, { stream: bytes !== undefined }),
            (cause) => Utf8Error.make({ cause, message: "Invalid UTF-8" }),
          ),
        );
      for await (const bytes of open()) {
        const text = decode(bytes);
        if (text) yield text;
      }
      const rest = decode();
      if (rest) yield rest;
    });
  }

  /** Encode text as UTF-8 bytes, for a response body. */
  encodeText(this: Stream<string, Err>): Stream<Uint8Array<ArrayBuffer>, Err> {
    return this.map((text) => encode(text)) as Stream<Uint8Array<ArrayBuffer>, Err>;
  }

  /**
   * Split text into lines at `\n`, `\r\n` or `\r`, even when a piece boundary cuts a line. A final line break does
   * not add an empty line. A line stays in memory until its line break arrives, with no length limit.
   */
  lines(this: Stream<string, Err>): Stream<string, Err> {
    const open = this.#open;
    return new Stream(async function* () {
      const breaks = /\r\n|\n|\r/g;
      let line = "";
      let afterReturn = false;
      for await (const text of open()) {
        if (!text) continue;
        // The \n of a \r\n that was cut in two: the line before the \r is already yielded.
        let start = afterReturn && text[0] === "\n" ? 1 : 0;
        breaks.lastIndex = start;
        for (let found = breaks.exec(text); found; found = breaks.exec(text)) {
          yield line + text.slice(start, found.index);
          line = "";
          start = breaks.lastIndex;
        }
        line += text.slice(start);
        afterReturn = text.endsWith("\r");
      }
      if (line) yield line;
    });
  }

  // -- reading it ---------------------------------------------------------------------------------------

  /** Read all values into an array. All values must fit in memory, so for large data use `forEach` or `reduce`. */
  toArray(): AsyncResult<Value[], Err> {
    return this.reduce<Value[], Value[]>((all, value) => {
      all.push(value);
      return all;
    }, []);
  }

  /** Run `action` on each value, one after another. The first failure stops the read. */
  forEach<R>(action: (value: Value, index: number) => R): AsyncResult<void, Err | ErrorOf<R>> {
    return this.#read(async (values) => {
      let index = 0;
      for await (const value of values) unwrap(await action(value, index++));
    });
  }

  /** Combine all values into one total, starting from `initial`. */
  reduce<Total, R>(
    combine: (
      total: Total,
      value: Value,
      index: number,
    ) => R & (ValueOf<R> extends Total ? unknown : never),
    initial: Total,
  ): AsyncResult<Total, Err | ErrorOf<R>> {
    return this.#read(async (values) => {
      let total = initial;
      let index = 0;
      for await (const value of values) total = unwrap(await combine(total, value, index++));
      return total;
    });
  }

  /** The first value, or `undefined` for an empty stream. The stream closes the source after the first value. */
  first(): AsyncResult<Value | undefined, Err> {
    return this.take(1)
      .toArray()
      .map((values) => values[0]) as AsyncResult<Value | undefined, Err>;
  }

  /**
   * Run `attempt` on every value, and collect both successes and failures, for example to report every bad row of
   * an import. A failed result from `attempt` does not end the stream. Only a failure of the stream itself does.
   *
   * @example
   * ```ts
   * import { Num } from "cerojs/utils";
   * import { Stream } from "cerojs/stream";
   *
   * const result = await Stream.from(["1", "x", "3"]).partitionResults(text => Num.parseInteger(text));
   * // Ok({ values: [1, 3], errors: [NumError] })
   * ```
   */
  partitionResults<R>(
    attempt: (value: Value, index: number) => R,
  ): AsyncResult<{ values: ValueOf<R>[]; errors: ErrorOf<R>[] }, Err> {
    return this.#read(async (stream) => {
      const values: ValueOf<R>[] = [];
      const errors: ErrorOf<R>[] = [];
      let index = 0;
      for await (const value of stream) {
        const outcome: unknown = await attempt(value, index++);
        if (Result.isResult(outcome) && !outcome.ok) errors.push(outcome.error);
        else values.push(unwrap(outcome));
      }
      return { values, errors };
    });
  }

  /**
   * Convert to a `ReadableStream`, such as for `new Response(...)`. A response body needs bytes, so call
   * `encodeText()` on a stream of text first. A failure becomes the error of the `ReadableStream`. Cancelling the
   * `ReadableStream` closes the source.
   */
  toReadable(): ReadableStream<Value> {
    const values = this.#open();
    return new ReadableStream<Value>(
      {
        async pull(controller) {
          try {
            const next = await values.next();
            if (next.done) controller.close();
            else controller.enqueue(next.value);
          } catch (cause) {
            controller.error(cause instanceof Failure ? cause.error : cause);
          }
        },
        async cancel() {
          await values.return();
        },
      },
      { highWaterMark: 0 },
    );
  }

  /**
   * Read with `for await`, one result per value. A failed result is the last item. Inside `Result.fn`, `yield*`
   * takes the value, or stops the function with the failure.
   *
   * @example
   * ```ts
   * import { Result } from "cerojs";
   *
   * const load = Result.fn("load")(async function* () {
   *   for await (const result of stream) {
   *     const row = yield* result;
   *   }
   * });
   * ```
   */
  async *[Symbol.asyncIterator](): AsyncGenerator<Result<Value, Err>, void, undefined> {
    try {
      for await (const value of this.#open()) yield Result.ok(value) as Result<Value, Err>;
    } catch (cause) {
      if (!(cause instanceof Failure)) throw cause;
      yield Result.error(cause.error as Err) as Result<Value, Err>;
    }
  }

  /** Pass the values to `read`, and return the value of `read` or the failure that ended the stream. */
  #read<T>(
    read: (values: AsyncGenerator<Value, void, undefined>) => Promise<T>,
  ): AsyncResult<T, any> {
    return Result.fromAsync(async () => {
      try {
        return Result.ok(await read(this.#open()));
      } catch (cause) {
        if (cause instanceof Failure) return Result.error(cause.error);
        throw cause;
      }
    }) as AsyncResult<T, any>;
  }
}

/**
 * Close a generator. A generator that waits for its source closes only when the source settles. An idle connection
 * may never settle, so `close` does not await that generator.
 */
async function close(values: AsyncGenerator<unknown>, waiting: boolean): Promise<void> {
  const closed = values.return(undefined);
  if (waiting) closed.catch(() => {});
  else await closed;
}

async function* mergeAll(sources: AsyncGenerator<unknown>[]): AsyncGenerator<any, void, undefined> {
  type Arrival = { source: AsyncGenerator<unknown>; next: IteratorResult<unknown> };
  const waiting = new Map<AsyncGenerator<unknown>, Promise<Arrival>>();
  const pull = (source: AsyncGenerator<unknown>) => {
    const arrival = source.next().then((next) => ({ source, next }));
    // Only one arrival is awaited at a time, so another may fail with nobody looking.
    arrival.catch(() => {});
    waiting.set(source, arrival);
  };
  try {
    sources.forEach(pull);
    while (waiting.size > 0) {
      const { source, next } = await Promise.race(waiting.values());
      waiting.delete(source);
      if (next.done) continue;
      yield next.value;
      pull(source);
    }
  } finally {
    await Promise.all(sources.map((source) => close(source, waiting.has(source))));
  }
}

type Transform = (value: any, index: number) => unknown;

async function* mapInTurn(
  source: AsyncGenerator<unknown>,
  transform: Transform,
): AsyncGenerator<any, void, undefined> {
  let index = 0;
  for await (const value of source) yield unwrap(await transform(value, index++));
}

type Outcome = { readonly value: unknown } | { readonly cause: unknown };

/** Resolve to an outcome instead of rejecting, so an early failed call is not an unhandled rejection. */
const settle = async (run: () => unknown): Promise<Outcome> => {
  try {
    return { value: unwrap(await run()) };
  } catch (cause) {
    return { cause };
  }
};

/** Keep up to `limit` calls running, and yield their results in source order. */
async function* mapTogether(
  source: AsyncGenerator<unknown>,
  transform: Transform,
  limit: number,
): AsyncGenerator<any, void, undefined> {
  const calls: { outcome?: Outcome; settled: Promise<void> }[] = [];
  let index = 0;
  let pulling: Promise<void> | undefined;
  let ended = false;
  let sourceFailure: { readonly cause: unknown } | undefined;

  const pull = async () => {
    try {
      const next = await source.next();
      if (next.done) {
        ended = true;
        return;
      }
      const at = index++;
      const call: (typeof calls)[number] = { settled: Promise.resolve() };
      call.settled = settle(() => transform(next.value, at)).then((outcome) => {
        call.outcome = outcome;
      });
      calls.push(call);
    } catch (cause) {
      ended = true;
      sourceFailure = { cause };
    } finally {
      pulling = undefined;
    }
  };

  try {
    for (;;) {
      if (!ended && !pulling && calls.length < limit) pulling = pull();
      const next = calls[0];
      if (next?.outcome) {
        calls.shift();
        if ("cause" in next.outcome) throw next.outcome.cause;
        yield next.outcome.value;
      } else if (next || pulling) {
        // Do not wait for the source when a result may be ready first, nor the other way round.
        await Promise.race([next?.settled, pulling].filter((wait) => wait !== undefined));
      } else if (sourceFailure) {
        throw sourceFailure.cause;
      } else {
        return;
      }
    }
  } finally {
    await close(source, pulling !== undefined);
  }
}
