/**
 * Work through data that arrives over time or does not fit in memory: a request or response body, a large
 * file, a long list of requests.
 *
 * `await request.text()` is fine until someone uploads 2 GB, and a Worker has 128 MB. With a stream you write
 * the same steps, such as `map`, `filter` and `chunks`, and only the piece in hand is in memory.
 *
 * The hard parts are done: a line or a character cut in two between pieces, a reader slower than the source, a
 * failure in the middle, and closing the source when you stop early.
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

/** What a stream can read: an array, a generator, a `ReadableStream`, another stream, or a body that is `null`. */
export type Source<T> = AsyncIterable<T> | Iterable<T> | null | undefined;

type ValueOf<R> = Result.InferValue<Awaited<R>>;
type ErrorOf<R> = Result.InferError<Awaited<R>>;
type ItemOf<S> = S extends null | undefined ? never : S extends Source<infer T> ? T : never;

/**
 * What reading a source can fail with: that of its items, and a `ReadError` for a `ReadableStream`. By its method,
 * since each runtime declares its own `ReadableStream`.
 */
export type SourceError<S> =
  | ErrorOf<ItemOf<S>>
  | (S extends { getReader(...args: any): unknown } ? ReadError : never);

/** A `ReadableStream`, such as the body of a request, broke while it was read: the connection was lost, or it is locked. */
export class ReadError
  extends /* @__PURE__ */ TaggedError("ReadError")<{
    message: string;
    cause: unknown;
  }> {}

/** Whether it is a `ReadableStream`, whose failures come from outside and are not a bug of a generator. */
export const isReadable = (source: unknown): boolean =>
  typeof (source as { getReader?: unknown } | null | undefined)?.getReader === "function";

/** Thrown inside the generators to end a stream with an expected failure. Never leaves this file. */
class Failure {
  readonly error: unknown;
  constructor(error: unknown) {
    this.error = error;
  }
}

/** The value of a result, or the item itself if it is not one. A failed result ends the stream. */
function unwrap(item: unknown): any {
  if (!Result.isResult(item)) return item;
  if (!item.ok) throw new Failure(item.error);
  return item.value;
}

/** A count that makes no sense, such as `take(-1)` or `chunks(0)`. The stream ends with it, and reads nothing. */
export class InvalidCount
  extends /* @__PURE__ */ TaggedError("InvalidCount")<{
    count: number;
    message: string;
  }> {}

/**
 * `never` for a literal that is right, as in `chunks(100)`, so that it adds no failure to handle. `Zero` is
 * whether 0 is one of them.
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

/** Ends the stream if the count is wrong. For the start of a generator. */
function checkCount(name: string, count: number, least: number): void {
  if (Number.isSafeInteger(count) && count >= least) return;
  const message = `${name} must be a safe integer of at least ${least}, got ${count}`;
  throw new Failure(InvalidCount.make({ count, message }));
}

/**
 * A sequence of values that arrive over time, and the errors it can end with.
 *
 * Nothing runs until you read it with `toArray`, `forEach`, `reduce`, `first`, `partitionResults`,
 * `toReadable` or `for await`. Values are pulled one by one, so a slow reader slows the source down,
 * and stopping early closes the source.
 *
 * A callback can return a value, a `Result` or a promise of either. The first failure ends the stream
 * and is what reading it returns. An exception thrown by a callback is not caught.
 */
export class Stream<Value, Err = never> {
  readonly #open: () => AsyncGenerator<Value, void, undefined>;

  private constructor(open: () => AsyncGenerator<Value, void, undefined>) {
    this.#open = open;
  }

  /**
   * Read a source. `null`, as in `request.body` without a body, is an empty stream. Items that are
   * results are unwrapped, and a failed one ends the stream. A `ReadableStream` that breaks, as when a connection
   * drops halfway through a body, is a `ReadError`.
   *
   * @param onThrow - Turns an exception of the source into the failure, instead of the `ReadError`. Without it, what
   *   a generator of yours throws goes on as it is.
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
   * Read several sources at once and take values as they arrive, whichever comes first. Each source has
   * one value waiting at most. A failure in any of them ends the stream and closes the others.
   */
  static merge<Sources extends readonly Source<any>[]>(
    ...sources: Sources
  ): Stream<ValueOf<ItemOf<Sources[number]>>, SourceError<Sources[number]>> {
    return new Stream(() => mergeAll(sources.map((source) => Stream.from(source).#open())));
  }

  // -- changing it --------------------------------------------------------------------------------------

  /**
   * Turn each value into another.
   *
   * @param options - `concurrency` runs the callback on several values at once, one by default. Values
   *   still come out in order. When the stream ends early, calls already running are not cancelled.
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

  /** Keep the values that pass a test. */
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

  /** Turn each value into a list or stream, and read them one after another. */
  flatMap<S extends Source<any>>(
    transform: (value: Value, index: number) => S,
  ): Stream<ValueOf<ItemOf<S>>, Err | SourceError<S>> {
    const open = this.#open;
    return new Stream(async function* () {
      let index = 0;
      for await (const value of open()) yield* Stream.from(transform(value, index++)).#open();
    });
  }

  /** Do something with each value and pass it on, once that has finished. A failure ends the stream. */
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

  /** The first `count` values. The source is closed after them, without reading one more. */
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

  /** Everything after the first `count` values. */
  drop<const N extends number>(count: N): Stream<Value, Err | CountError<N, true>> {
    const open = this.#open;
    return new Stream(async function* () {
      checkCount("count", count, 0);
      let index = 0;
      for await (const value of open()) if (index++ >= count) yield value;
    });
  }

  /** Pair each value with its position, from 0: `[index, value]`. After a `filter`, it numbers what is left. */
  enumerate(): Stream<[index: number, value: Value], Err> {
    return this.map((value, index) => [index, value]) as Stream<[number, Value], Err>;
  }

  /** Pair each value with the one at the same position in another source. Ends with the shorter one. */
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

  /** Like `reduce`, with every step: `scan((total, n) => total + n, 0)` turns 1, 2, 3 into 1, 3, 6. */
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

  /** Group values into arrays of `size`, to work in batches. The last one can be shorter. */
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
   * stream with a `Utf8Error`. A leading byte order mark is dropped.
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
   * Split text into lines, at any kind of line break, wherever the pieces were cut. A final break does
   * not add an empty line.
   */
  lines(this: Stream<string, Err>): Stream<string, Err> {
    const open = this.#open;
    return new Stream(async function* () {
      const breaks = /\r\n|\n|\r/g;
      let line = "";
      let afterReturn = false;
      for await (const text of open()) {
        if (!text) continue;
        // The \n of a \r\n that was cut in two: its line is already out.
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

  /** Read everything into an array. */
  toArray(): AsyncResult<Value[], Err> {
    return this.reduce<Value[], Value[]>((all, value) => {
      all.push(value);
      return all;
    }, []);
  }

  /** Do something with each value, one after another. The first failure stops it. */
  forEach<R>(action: (value: Value, index: number) => R): AsyncResult<void, Err | ErrorOf<R>> {
    return this.#read(async (values) => {
      let index = 0;
      for await (const value of values) unwrap(await action(value, index++));
    });
  }

  /** Combine all values into one. */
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

  /** The first value, or `undefined` if there is none. The source is closed after it. */
  first(): AsyncResult<Value | undefined, Err> {
    return this.take(1)
      .toArray()
      .map((values) => values[0]) as AsyncResult<Value | undefined, Err>;
  }

  /**
   * Try something on every value and keep both outcomes, for example to report every bad row of an
   * import. Only a failure of the stream itself ends it.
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
   * A `ReadableStream`, for `new Response(...)` or anything else that takes one. A response body needs
   * bytes, so end a stream of text with `encodeText()`. A failure becomes the error of the
   * `ReadableStream`, and cancelling it closes the source.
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
   * Read with `for await`, one result per value. A failure is the last one. Inside `Result.fn`,
   * `yield*` takes the value or stops there.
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

  /** Read the values with `read`, and return its value or the failure that ended the stream. */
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
 * Close a generator. One that is still waiting for its source closes when that settles, which for an idle
 * connection may be never, so it is not awaited.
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

/** Settle to an outcome instead of rejecting, so a call that fails early is not an unhandled rejection. */
const settle = async (run: () => unknown): Promise<Outcome> => {
  try {
    return { value: unwrap(await run()) };
  } catch (cause) {
    return { cause };
  }
};

/** Keep up to `limit` calls running, and hand over their results in the order of the source. */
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
