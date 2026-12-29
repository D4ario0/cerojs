import type {
  AnyAsyncFunction,
  AnyFunction,
  AnyPromise,
  AnyValue,
  Contains,
  NativeError,
} from "./helpers.ts";
import { isAsyncFn, isAsyncGenerator, isGenerator, isPromise } from "./helpers.ts";
import type { Result as OuterResult } from "../../result.ts";
import { hasBrand } from "../brand.ts";
import { dispatch, type Cases, type CheckCases, type Output } from "../match.ts";
import {
  DeserializeError,
  matchFailure,
  rebuild,
  type AnyTaggedError,
} from "../../tagged-error.ts";
import {
  toFields,
  type CoversTags,
  type ErrorClass,
  type ErrorOf,
  type Reply,
  type Serialized,
} from "../serialize.ts";

type InferError<T> =
  T extends AsyncResult<any, infer Error>
    ? Error
    : T extends Result<any, infer Error>
      ? Error
      : never;
type InferValue<T> =
  T extends AsyncResult<infer Value, any> ? Value : T extends Result<infer Value, any> ? Value : T;

// A skipped callback cannot tell us whether an ordinary function would return a promise.
type SkippedError<T> = OuterResult<never, InferError<T>>;
type SkippedSuccess<T> = OuterResult<InferValue<T>, never>;

// What `tap` adds to the error channel: the failure of a returned (or awaited) result, if any.
type TapError<R> = 0 extends 1 & R
  ? never
  : R extends PromiseLike<infer P>
    ? TapError<P>
    : InferError<R>;
// A promise-returning `tap` makes the chain async; a skipped async `tap` keeps the sync failure.
// An action typed `any` (an untyped callback, a mock) is treated as returning nothing.
type TapResult<This, R> = 0 extends 1 & R
  ? OuterResult<InferValue<This>, InferError<This>>
  : R extends PromiseLike<any>
    ? SkippedError<This> | AsyncResult<InferValue<This>, InferError<This> | TapError<R>>
    : OuterResult<InferValue<This>, InferError<This> | TapError<R>>;

// The same for `tapError`: a skipped async `tapError` keeps the sync success.
type TapErrorResult<This, R> = 0 extends 1 & R
  ? OuterResult<InferValue<This>, InferError<This>>
  : R extends PromiseLike<any>
    ? SkippedSuccess<This> | AsyncResult<InferValue<This>, InferError<This> | TapError<R>>
    : OuterResult<InferValue<This>, InferError<This> | TapError<R>>;

// What `map` gives: the errors of both, and an `AsyncResult` when the callback is asynchronous.
type MapResult<This, ReturnType, U> =
  // Only failure is possible when the success type is never.
  [InferValue<This>] extends [never]
    ? IfReturnsAsync<
        ReturnType,
        SkippedError<This> | AsyncResult<InferValue<This>, InferError<This>>,
        SkippedError<This>
      >
    : // In case of a generator function callback...
      [ReturnType] extends [Generator | AsyncGenerator]
      ? IfGeneratorAsync<
          ReturnType,
          | SkippedError<This>
          | AsyncResult<
              InferGeneratorReturn<ReturnType>,
              InferGeneratorError<ReturnType> | InferError<This>
            >,
          OuterResult<
            InferGeneratorReturn<ReturnType>,
            InferGeneratorError<ReturnType> | InferError<This>
          >
        >
      : //  In case of an async function callback...
        [ReturnType] extends [Promise<infer PValue>]
        ? PValue extends U
          ? SkippedError<This> | AsyncResult<ExtractValue<U>, InferError<This> | ExtractError<U>>
          : never
        : // In case of a regular function callback...
          IfReturnsAsync<
            ReturnType,
            ReturnType extends U
              ? | SkippedError<This>
                | AsyncResult<ExtractValue<U>, InferError<This> | ExtractError<U>>
              : never,
            ReturnType extends U
              ? OuterResult<ExtractValue<U>, InferError<This> | ExtractError<U>>
              : never
          >;

// What `recover` gives: only the errors of the callback are left.
type RecoverResult<This, ReturnType, U> =
  // Only success is possible when the error type is never.
  [InferError<This>] extends [never]
    ? IfReturnsAsync<
        ReturnType,
        SkippedSuccess<This> | AsyncResult<InferValue<This>, InferError<This>>,
        SkippedSuccess<This>
      >
    : // In case of a generator function callback...
      [ReturnType] extends [Generator | AsyncGenerator]
      ? IfGeneratorAsync<
          ReturnType,
          | SkippedSuccess<This>
          | AsyncResult<
              InferGeneratorReturn<ReturnType> | InferValue<This>,
              InferGeneratorError<ReturnType>
            >,
          OuterResult<
            InferGeneratorReturn<ReturnType> | InferValue<This>,
            InferGeneratorError<ReturnType>
          >
        >
      : // In case of an async function callback...
        [ReturnType] extends [Promise<infer PValue>]
        ? PValue extends U
          ? SkippedSuccess<This> | AsyncResult<InferValue<This> | ExtractValue<U>, ExtractError<U>>
          : never
        : // In case of a regular function callback...
          IfReturnsAsync<
            ReturnType,
            ReturnType extends U
              ? | SkippedSuccess<This>
                | AsyncResult<InferValue<This> | ExtractValue<U>, ExtractError<U>>
              : never,
            ReturnType extends U
              ? OuterResult<InferValue<This> | ExtractValue<U>, ExtractError<U>>
              : never
          >;

// The failed result a `tap` or `tapError` action returned, or undefined for anything else.
function tapFailure(outcome: unknown): AnyOuterResult | undefined {
  return ResultFactory.isResult(outcome) && !outcome.ok ? outcome : undefined;
}

function caught(cause: unknown, transform?: (cause: unknown) => unknown) {
  if (transform) return transform(cause);
  return cause instanceof Error ? cause : new Error("Non-Error exception", { cause });
}

/** Call `fn` and turn what it returns, sync or async, into a result. Exceptions are not caught. */
function run(fn: AnyFunction): AnyResult | AnyAsyncResult {
  const returnValue = fn();

  if (isGenerator(returnValue) || isAsyncGenerator(returnValue)) {
    return runGenerator(returnValue);
  }

  if (isPromise(returnValue)) {
    return fromPromise(returnValue);
  }

  return ResultFactory.isResult(returnValue) ? returnValue : ResultFactory.ok(returnValue);
}

/** Drive a generator: unwrap each yielded result, and stop at the first failure. */
function runGenerator(it: Generator | AsyncGenerator) {
  function handleResult(result: AnyResult) {
    if (!result.ok) {
      return iterate(it.return(result));
    }

    return iterate(it.next(result.value));
  }

  function handleStep(step: IteratorResult<unknown>): AnyResult | Promise<AnyResult> {
    if (step.done) {
      if (ResultFactory.isResult(step.value) || ResultFactory.isAsyncResult(step.value)) {
        return step.value;
      }

      return ResultFactory.ok(step.value);
    }

    if (ResultFactory.isResult(step.value)) {
      return handleResult(step.value);
    }

    if (ResultFactory.isAsyncResult(step.value)) {
      return step.value.then(handleResult);
    }

    return iterate(it.next(step.value)); // unlikely to happen, but just in case
  }

  function iterate(iteratorResult: IteratorResult<unknown> | Promise<IteratorResult<unknown>>) {
    return isPromise(iteratorResult) ? iteratorResult.then(handleStep) : handleStep(iteratorResult);
  }

  const result = iterate(it.next())!;

  return isPromise(result) ? fromPromise(result) : result;
}

/** An AsyncResult that rejects when `promise` does. */
function fromPromise(promise: AnyPromise) {
  return new AsyncResult((resolve, reject) => {
    promise
      .then((value) => resolve(ResultFactory.isResult(value) ? value : ResultFactory.ok(value)))
      .catch(reject);
  });
}

/** An AsyncResult of a result that is already there, for an async callback that was skipped. */
function alreadySettled(result: AnyResult) {
  return new AsyncResult<any, any>((resolve) => resolve(result as any));
}

/** An AsyncResult that fails when `promise` rejects. */
function fromPromiseCatching(promise: AnyPromise, transform?: (error: unknown) => unknown) {
  return new AsyncResult((resolve, reject) => {
    promise
      .then((value) => resolve(ResultFactory.isResult(value) ? value : ResultFactory.ok(value)))
      .catch((caughtError) => {
        resolve(ResultFactory.error(caught(caughtError, transform)));
      })
      .catch(reject);
  });
}

type AnyResult = Result<any, any>;
type AnyOuterResult = OuterResult<any, any>;
type AnyAsyncResult = AsyncResult<any, any>;

type Combinable = AnyOuterResult | PromiseLike<AnyOuterResult>;
type Settled<T> = T extends PromiseLike<infer R> ? R : T;
type AllValues<Items extends readonly unknown[]> = {
  -readonly [K in keyof Items]: InferValue<Settled<Items[K]>>;
};
type AllErrors<Items extends readonly unknown[]> = InferError<Settled<Items[number]>>;
type AllResult<Items extends readonly unknown[]> = [
  Extract<Items[number], PromiseLike<unknown>>,
] extends [never]
  ? OuterResult<AllValues<Items>, AllErrors<Items>>
  : AsyncResult<AllValues<Items>, AllErrors<Items>>;

type ReturningValue<T> = Result<T, any> | AsyncResult<T, any> | Promise<ReturningValue<T>> | T;

type ReturningError<T> = Result<any, T> | AsyncResult<any, T> | Promise<ReturningError<T>>;

type ExtractValue<T> = T extends ReturningValue<infer Value> ? Value : T;
type ExtractError<T> = T extends ReturningError<infer Error> ? Error : never;

type ReturnsAsync<T> = Contains<T, AnyAsyncResult | AnyPromise | AsyncGenerator>;
type IfReturnsAsync<T, Yes, No> = ReturnsAsync<T> extends true ? Yes : No;

type ValueOr<Value, Err, Or> = [Err] extends [never]
  ? [Value] extends [never]
    ? Or
    : Value
  : Value | Or;

type ErrorOr<Value, Err, Or> = [Value] extends [never]
  ? [Err] extends [never]
    ? Or
    : Err
  : Err | Or;

type SyncOrAsyncGenerator<Y, R, N> = Generator<Y, R, N> | AsyncGenerator<Y, R, N>;

export type InferGeneratorReturn<T> =
  T extends SyncOrAsyncGenerator<any, infer R, any> ? ExtractValue<R> : never;

export type InferGeneratorError<T> = [T] extends [SyncOrAsyncGenerator<never, infer R, any>]
  ? InferError<R>
  : T extends SyncOrAsyncGenerator<{ error: infer E }, infer R, any>
    ? E | InferError<R>
    : never;

type IsGeneratorAsync<T> =
  T extends SyncOrAsyncGenerator<infer Info, infer R, any>
    ? Contains<Info, { async: true }> extends true
      ? true
      : Contains<T, AsyncGenerator<any, any, any>> extends true
        ? true
        : Contains<R, AnyAsyncResult> extends true
          ? true
          : false
    : false;

export type IfGeneratorAsync<T, Yes, No> = IsGeneratorAsync<T> extends true ? Yes : No;

// What the body of `Result.fn` can return.
type FnBody = Generator | AsyncGenerator | AnyOuterResult | Promise<AnyOuterResult>;

type FnResult<Args extends unknown[], T> = (
  ...args: Args
) => [T] extends [Generator | AsyncGenerator]
  ? IfGeneratorAsync<
      T,
      AsyncResult<InferGeneratorReturn<T>, InferGeneratorError<T>>,
      OuterResult<InferGeneratorReturn<T>, InferGeneratorError<T>>
    >
  : [T] extends [Promise<any>]
    ? AsyncResult<InferValue<Awaited<T>>, InferError<Awaited<T>>>
    : OuterResult<InferValue<T>, InferError<T>>;

/**
 * A promise that resolves to a {@link Result}.
 *
 * What an asynchronous function that can fail gives back. It is a real promise, so `await` it when you want the
 * `Result`. Before that you can already use `map`, `match` and the rest, without an `await` for each step.
 *
 * @typeParam Value - The value available on success.
 * @typeParam Err - The expected failures carried by the result.
 *
 * @remarks
 * `Result.fromAsync` preserves promise rejections. Use `Result.try` to turn a rejection into a
 * failed result.
 *
 * @example
 * ```ts
 * import { Result } from "cerojs";
 *
 * const count = Result.fromAsync(Promise.resolve(["a", "b"])).map(items => items.length);
 * const result = await count;
 * if (result.ok) console.log(result.value); // 2
 * ```
 *
 * @category types
 */
export class AsyncResult<Value, Err> extends Promise<OuterResult<Value, Err>> {
  /**
   * @internal
   */
  constructor(executor: ConstructorParameters<typeof Promise>[0]) {
    super(executor as any);
  }

  /**
   * Utility getter to infer the value type of the result.
   * Note: this getter does not hold any value, it's only used for type inference.
   */
  declare $inferValue: Value;

  /**
   * Utility getter to infer the error type of the result.
   * Note: this getter does not hold any value, it's only used for type inference.
   */
  declare $inferError: Err;

  /** Delegate with `yield*` in `Result.gen` to await the result and stop on failure. */
  *[Symbol.iterator](): Generator<{ error: Err; async: true }, Value, any> {
    return yield this as any;
  }

  /** @internal */
  get "~cerojs"(): "AsyncResult" {
    return "AsyncResult";
  }

  /**
   * Identify this instance as an AsyncResult.
   *
   * @category inspection
   */
  get isAsyncResult(): true {
    return true;
  }

  /**
   * Return the failure or `null` on success.
   *
   * @category inspection
   */
  async errorOrNull(): Promise<ErrorOr<Value, Err, null>> {
    const result = (await this) as Result<Value, Err>;
    return result.errorOrNull();
  }

  /**
   * Return the success value or `null` on failure.
   *
   * @category inspection
   */
  async getOrNull(): Promise<ValueOr<Value, Err, null>> {
    const result = (await this) as Result<Value, Err>;
    return result.getOrNull();
  }

  /**
   * Retrieves the encapsulated value of the result, or a default value if the result is a failure.
   *
   * @param defaultValue - The value to return if the result is a failure.
   *
   * @returns The encapsulated value if the result is successful, otherwise the default value.
   *
   * @example
   * obtaining the value of a result, or a default value
   * ```ts
   * declare const result: AsyncResult<number, Error>;
   *
   * const value = await result.getOrDefault(0); // number
   * ```
   *
   * @example
   * using a different type for the default value
   * ```ts
   * declare const result: AsyncResult<number, Error>;
   *
   * const value = await result.getOrDefault("default"); // number | string
   * ```
   *
   * @category inspection
   */
  async getOrDefault<Else>(defaultValue: Value | Else): Promise<Value | Else> {
    const result = (await this) as Result<Value, Err>;
    return result.getOrDefault(defaultValue);
  }

  /**
   * Retrieves the value of the result, or transforms the error using the `onFailure` callback into a value.
   *
   * @param onFailure - callback function which allows you to transform the error into a value. The callback can be async as well.
   * @returns either the value if the result is successful, or the transformed error.
   *
   * @example
   * transforming the error into a value
   * ```ts
   * declare const result: AsyncResult<number, Error>;
   *
   * const value = await result.getOrElse((error) => 0); // number
   * ```
   *
   * @example
   * using an async callback
   * ```ts
   * const value = await result.getOrElse(async (error) => 0); // number
   * ```
   *
   * @category inspection
   */
  async getOrElse<This extends AnyAsyncResult, Else>(
    this: This,
    onFailure: (error: InferError<This>) => Else,
  ) {
    const result = (await this) as Result<Value, InferError<This>>;
    return result.getOrElse<typeof result, Else>(onFailure) as Promise<
      InferValue<This> | (Else extends AnyPromise ? Awaited<Else> : Else)
    >;
  }

  /**
   * Resolve to the success value or reject with the stored error itself on failure.
   *
   * @category inspection
   */
  async getOrThrow(): Promise<Value> {
    const result = (await this) as Result<Value, Err>;
    return result.getOrThrow();
  }

  /**
   * Handle every outcome in one place, as `match` does on a `Result`. Resolves to what the matching
   * case returns, and rejects if it throws.
   *
   * @example
   * ```ts
   * import { Result, TaggedError, type AsyncResult } from "cerojs";
   *
   * class NotFound extends TaggedError("NotFound")<{ id: number }> {}
   * declare function findUser(id: number): AsyncResult<{ name: string }, NotFound>;
   *
   * const response = await findUser(1).match({
   *   Ok: user => Response.json(user),
   *   NotFound: e => new Response(`No user ${e.id}`, { status: 404 }),
   * });
   * ```
   *
   * @category matching
   */
  async match<This extends AnyAsyncResult, C extends Cases<InferValue<This>, InferError<This>>>(
    this: This,
    cases: C & CheckCases<C, InferValue<This>, InferError<This>>,
  ): Promise<Awaited<Output<C>>> {
    const result = (await this) as AnyResult;
    return (await result.match(cases as never)) as Awaited<Output<C>>;
  }

  /**
   * Run a side effect with the error and keep the failure: error logs, alerts, metrics. Successes
   * skip `action` and pass through unchanged.
   *
   * When `action` returns a `Result` or `AsyncResult` (or a promise of one), a failure there
   * replaces the original one, as with Effect's `tapError`; a success there is discarded and the
   * original failure kept. Any other return value is ignored. An exception thrown by `action`
   * rejects the chain.
   *
   * @example
   * ```ts
   * declare const amount: AsyncResult<number, Error>;
   *
   * amount.tapError(error => console.error("charge failed", error)); // AsyncResult<number, Error>
   * ```
   *
   * @category observation
   */
  tapError<This extends AnyAsyncResult, R>(
    this: This,
    action: (error: InferError<This>) => R,
  ): AsyncResult<InferValue<This>, InferError<This> | TapError<R>> {
    return new AsyncResult((resolve, reject) =>
      this.then(async (result) => {
        if (result.ok) return resolve(result);
        const outcome: unknown = await action(result.error as InferError<This>);
        resolve(tapFailure(outcome) ?? result);
      }).catch(reject),
    );
  }

  /**
   * Run a side effect with the success value and keep the value: server logs, metrics, audit
   * records. Failures skip `action` and pass through unchanged.
   *
   * When `action` returns a `Result` or `AsyncResult` (or a promise of one), a failure there
   * becomes the failure of the chain, as with Effect's `tap`; its success value is discarded.
   * Any other return value is ignored. An exception thrown by `action` rejects the chain.
   *
   * @example
   * ```ts
   * declare const amount: AsyncResult<number, Error>;
   * declare function audit(amount: number): AsyncResult<void, AuditError>;
   *
   * amount
   *   .tap(value => console.log(`amount: ${value}`)) // AsyncResult<number, Error>
   *   .tap(value => audit(value)); // AsyncResult<number, Error | AuditError>
   * ```
   *
   * @category observation
   */
  tap<This extends AnyAsyncResult, R>(
    this: This,
    action: (value: InferValue<This>) => R,
  ): AsyncResult<InferValue<This>, InferError<This> | TapError<R>> {
    return new AsyncResult((resolve, reject) =>
      this.then(async (result) => {
        if (!result.ok) return resolve(result);
        const outcome: unknown = await action(result.value as InferValue<This>);
        resolve(tapFailure(outcome) ?? result);
      }).catch(reject),
    );
  }

  /**
   * Fail with `onFail(value)` when `predicate` returns false for the success value.
   * A type guard narrows the success type. Existing failures pass through unchanged.
   *
   * @category transformation
   */
  filterOrFail<This extends AnyAsyncResult, Narrowed extends InferValue<This>, NewError>(
    this: This,
    predicate: (value: InferValue<This>) => value is Narrowed,
    onFail: (value: InferValue<This>) => NewError,
  ): AsyncResult<Narrowed, InferError<This> | NewError>;
  filterOrFail<This extends AnyAsyncResult, NewError>(
    this: This,
    predicate: (value: InferValue<This>) => boolean,
    onFail: (value: InferValue<This>) => NewError,
  ): AsyncResult<InferValue<This>, InferError<This> | NewError>;
  filterOrFail(predicate: (value: any) => boolean, onFail: (value: any) => unknown) {
    return new AsyncResult((resolve, reject) => {
      this.then((result) =>
        result.ok && !predicate(result.value) ? ResultFactory.error(onFail(result.value)) : result,
      ).then(resolve, reject);
    });
  }

  /**
   * Chain a Result or promised Result on success, preserving failures from either step.
   *
   * @category transformation
   */
  flatMap<This extends AnyAsyncResult, Next extends AnyOuterResult | Promise<AnyOuterResult>>(
    this: This,
    transform: (value: InferValue<This>) => Next,
  ): AsyncResult<InferValue<Awaited<Next>>, InferError<This> | InferError<Awaited<Next>>> {
    return new AsyncResult((resolve, reject) => {
      this.then((result) => (result.ok ? transform(result.value) : result)).then(resolve, reject);
    });
  }

  /**
   * Transforms the value of a successful result using the `transform` callback.
   * The `transform` callback can also be a generator function or a function that
   * returns other {@link Result} or {@link AsyncResult} instances, which will be returned
   * as-is (the `Error` types will be merged). Conceptually, it is similar to `Array.flatMap`.
   * This map operation will be ignored if the current result represents a failure.
   *
   * @param transform - callback function to transform the value of the result. The callback can be async or a generator function as well.
   * @returns a new {@linkcode AsyncResult} instance with the transformed value
   *
   * > [!NOTE]
   * > Any exceptions that might be thrown inside the `transform` callback are not caught, so it is your responsibility
   * > to handle these exceptions. Use `Result.try` around the code that throws to get a failed result instead.
   *
   * @example
   * transforming the value of a result
   * ```ts
   * declare const result: AsyncResult<number, Error>;
   *
   * const transformed = result.map((value) => value * 2); // AsyncResult<number, Error>
   * ```
   *
   * @example
   * returning a result instance
   * ```ts
   * declare const result: AsyncResult<number, Error>;
   * declare function multiplyByTwo(value: number): Result<number, Error>;
   *
   * const transformed = result.map((value) => multiplyByTwo(value)); // AsyncResult<number, Error>
   * ```
   *
   * @example
   * doing an async transformation
   * ```ts
   * declare const result: AsyncResult<number, Error>;
   *
   * const transformed = result.map(async (value) => value * 2); // AsyncResult<number, Error>
   * ```
   *
   * @example
   * returning an async result instance
   *
   * ```ts
   * declare const result: AsyncResult<number, Error>;
   * declare function storeValue(value: number): AsyncResult<boolean, Error>;
   *
   * const transformed = result.map((value) => storeValue(value)); // AsyncResult<boolean, Error>
   * ```
   *
   * @example
   * using a generator function to transform the value
   * ```ts
   * function* doubleValue(value: number) {
   *   return value * 2;
   * }
   *
   * declare const result: AsyncResult<number, Error>;
   * const transformed = result.map(doubleValue); // AsyncResult<number, Error>
   * ```
   *
   * @category transformation
   */
  map<This extends AnyAsyncResult, ReturnType, U = Awaited<ReturnType>>(
    this: This,
    transform: (value: InferValue<This>) => ReturnType,
  ) {
    return new AsyncResult<any, any>((resolve, reject) => {
      this.then(async (result) => resolve(await result.map(transform))).catch(reject);
    }) as [InferValue<This>] extends [never]
      ? AsyncResult<InferValue<This>, InferError<This>>
      : [ReturnType] extends [Generator | AsyncGenerator]
        ? AsyncResult<
            InferGeneratorReturn<ReturnType>,
            InferGeneratorError<ReturnType> | InferError<This>
          >
        : [ReturnType] extends [Promise<infer PValue>]
          ? PValue extends U
            ? AsyncResult<ExtractValue<U>, InferError<This> | ExtractError<U>>
            : never
          : ReturnType extends U
            ? AsyncResult<ExtractValue<U>, InferError<This> | ExtractError<U>>
            : never;
  }

  /**
   * Transforms the encapsulated error of a failed result using the `transform` callback into a new error.
   * This can be useful for instance to capture similar or related errors and treat them as a single higher-level error type
   * @param transform - callback function to transform the error of the result.
   * @returns new {@linkcode AsyncResult} instance with the transformed error.
   *
   * @example
   * transforming the error of a result
   * ```ts
   * const result = Result.try(() => fetch("https://example.com"))
   *  .flatMap((response) => Result.try(() => response.json() as Promise<Data>))
   *  .mapError((error) => new FetchDataError("Failed to fetch data", { cause: error }));
   * // AsyncResult<Data, FetchDataError>;
   * ```
   *
   * @category transformation
   */
  mapError<This extends AnyAsyncResult, NewError>(
    this: This,
    transform: (error: InferError<This>) => NewError,
  ) {
    return new AsyncResult<InferValue<This>, NewError>((resolve, reject) =>
      this.then(async (result) => {
        try {
          resolve(result.mapError(transform) as OuterResult<InferValue<This>, NewError>);
        } catch (error) {
          reject(error);
        }
      }).catch(reject),
    );
  }

  /**
   * Transforms a failed result using the `onFailure` callback into a successful result. Useful for falling back to
   * other scenarios when a previous operation fails.
   * The `onFailure` callback can also be a generator function or a function that
   * returns other {@link Result} or {@link AsyncResult} instances, which will be returned as-is (much like Array.flatMap).
   * After a recovery, logically, the result can only be a success. Therefore, the error type is set to `never`, unless
   * the `onFailure` callback returns a result-instance with another error type.
   *
   * @param onFailure - callback function to transform the error of the result. The callback can be async or a generator function as well.
   * @returns a new successful {@linkcode AsyncResult} instance when the result represents a failure, or the original instance
   * if it represents a success.
   *
   * > [!NOTE]
   * > Any exceptions that might be thrown inside the `onFailure` callback are not caught, so it is your responsibility
   * > to handle these exceptions. Use `Result.try` around the code that throws to get a failed result instead.
   *
   * @example
   * transforming the error into a value
   * Note: Since we recover after trying to persist in the database, we can assume that the `DbError` has been taken care
   * of and therefore it has been removed from the final result.
   * ```ts
   * declare function persistInDB(item: Item): AsyncResult<Item, DbError>;
   * declare function persistLocally(item: Item): AsyncResult<Item, IOError>;
   *
   * persistInDB(item).recover(() => persistLocally(item)); // AsyncResult<Item, IOError>
   * ```
   *
   * @category recovery
   */
  recover<This extends AnyAsyncResult, ReturnType, U = Awaited<ReturnType>>(
    this: This,
    onFailure: (error: InferError<This>) => ReturnType,
  ) {
    return new AsyncResult((resolve, reject) =>
      this.then(async (result) => {
        try {
          const outcome = await result.recover(onFailure);
          resolve(outcome as any);
        } catch (error) {
          reject(error);
        }
      }).catch(reject),
    ) as [InferError<This>] extends [never]
      ? AsyncResult<InferValue<This>, InferError<This>>
      : [ReturnType] extends [Generator | AsyncGenerator]
        ? AsyncResult<
            InferGeneratorReturn<ReturnType> | InferValue<This>,
            InferGeneratorError<ReturnType>
          >
        : [ReturnType] extends [Promise<infer PValue>]
          ? PValue extends U
            ? AsyncResult<InferValue<This> | ExtractValue<U>, ExtractError<U>>
            : never
          : ReturnType extends U
            ? AsyncResult<InferValue<This> | ExtractValue<U>, ExtractError<U>>
            : never;
  }

  /**
   * Print-friendly representation of the `AsyncResult` instance.
   *
   * @category conversion
   */
  override toString(): string {
    return "AsyncResult";
  }
}

/**
 * Represents the outcome of an operation that can either succeed or fail.
 */
export class Result<Value, Err, Ok extends boolean = boolean> {
  private readonly _value: Value;
  private readonly _error: Err;

  constructor(value: Value, error: Err) {
    this._value = value;
    this._error = error;
  }

  /**
   * Utility getter to infer the value type of the result.
   * Note: this getter does not hold any value, it's only used for type inference.
   */
  declare $inferValue: Value;

  /**
   * Utility getter to infer the error type of the result.
   * Note: this getter does not hold any value, it's only used for type inference.
   */
  declare $inferError: Err;

  /** Delegate with `yield*` in `Result.gen` to unwrap success or stop on failure. */
  *[Symbol.iterator](): Generator<{ error: Err; async: false }, Value, any> {
    return yield this as any;
  }

  /** @internal */
  get "~cerojs"(): "Result" {
    return "Result";
  }

  /**
   * Always `true`. To check a value you know nothing about, use {@link ResultFactory.isResult}.
   *
   * @category inspection
   */
  get isResult(): true {
    return true;
  }

  /**
   * The value of a success. Check `ok` first: before that, the type includes `undefined`.
   *
   * @example
   * ```ts
   * import type { Result } from "cerojs";
   *
   * declare const count: Result<number, "Offline">;
   *
   * count.value; // number | undefined
   * if (count.ok) count.value; // number
   * ```
   *
   * @category inspection
   */
  get value() {
    return this._value as Ok extends true ? Value : undefined;
  }

  /**
   * The error of a failure. Check `ok` first: before that, the type includes `undefined`.
   *
   * @example
   * ```ts
   * import type { Result } from "cerojs";
   *
   * declare const count: Result<number, "Offline">;
   *
   * if (!count.ok) count.error; // "Offline"
   * ```
   *
   * @category inspection
   */
  get error() {
    return this._error as Ok extends false ? Err : undefined;
  }

  private get success() {
    return this.error === undefined;
  }

  private get failure() {
    return this.error !== undefined;
  }

  /**
   * Whether it is a success. After you check it, TypeScript knows which of `value` and `error` is there.
   *
   * @example
   * ```ts
   * import { Result } from "cerojs";
   * import { Num } from "cerojs/utils";
   *
   * function double(text: string) {
   *   const number = Num.parseInteger(text);
   *   if (!number.ok) return number; // the failure, as it is
   *   return Result.ok(number.value * 2);
   * }
   * ```
   *
   * @category inspection
   */
  get ok() {
    return this.success as Ok;
  }

  /**
   * The error, or `null` for a success.
   *
   * @category inspection
   */
  errorOrNull() {
    return (this.failure ? this._error : null) as ErrorOr<Value, Err, null>;
  }

  /**
   * The value, or `null` for a failure. The error is lost, so use it when the reason does not matter.
   *
   * @category inspection
   */
  getOrNull() {
    return (this.success ? this._value : null) as ValueOr<Value, Err, null>;
  }

  /**
   * The value, or `defaultValue` for a failure. The default can have another type.
   *
   * @param defaultValue - What to return for a failure.
   *
   * @example
   * ```ts
   * import { Num } from "cerojs/utils";
   *
   * const page = Num.parseInteger("abc").getOrDefault(1); // 1
   * ```
   *
   * @category inspection
   */
  getOrDefault<Else>(defaultValue: Else): Value | Else {
    return this.success ? this._value : defaultValue;
  }

  /**
   * The value, or what `onFailure` makes from the error. Unlike {@link Result.getOrDefault}, it runs only for a
   * failure, and it knows which one.
   *
   * When `onFailure` is an `async` function you get a promise in both cases.
   *
   * @param onFailure - Gets the error and returns the value to use in its place.
   *
   * @example
   * ```ts
   * import { Result, TaggedError } from "cerojs";
   *
   * class OutOfStock extends TaggedError("OutOfStock")<{ left: number }> {}
   * declare const reserved: Result<number, OutOfStock>;
   *
   * const quantity = reserved.getOrElse((error) => error.left); // number
   * ```
   *
   * @category inspection
   */
  getOrElse<This extends AnyResult, Else>(
    this: This,
    onFailure: (error: InferError<This>) => Else,
  ): Else extends Promise<infer U> ? Promise<Value | U> : Value | Else {
    if (isAsyncFn(onFailure)) {
      return (this.success ? Promise.resolve(this._value) : onFailure(this._error)) as any;
    }

    return this.success ? this._value : (onFailure(this._error) as any);
  }

  /**
   * The value, or throw the error. It goes around the check of the compiler, so keep it for scripts, and for
   * where a failure is a bug. In a test, `expectOk` from `cerojs/testing` says more.
   *
   * @throws The error itself, even if it is not an `Error`.
   *
   * @example
   * ```ts
   * import { Json } from "cerojs/encoding";
   *
   * const config = Json.parse('{ "port": 8080 }').getOrThrow();
   * ```
   *
   * @category inspection
   */
  getOrThrow(): Value {
    if (this.success) {
      return this._value;
    }

    throw this._error;
  }

  /**
   * Answer for every outcome in one place: `Ok` for a success, and a case for the tag of each error. It returns
   * what the case returns.
   *
   * A missing case does not compile, and neither does one for an error that cannot happen. So when a step adds
   * a failure, every `match` shows you where to handle it.
   *
   * `Unknown` takes the errors you do not name, and those without a `_tag`. It gets an {@link Unknown}, with the
   * original in `cause`. It also turns off the check for missing cases, so add it only when the rest really end
   * the same way.
   *
   * Exceptions thrown by a case are not caught.
   *
   * @throws `TypeError` if an error reaches it without a case, which only happens in code without types.
   *
   * @example
   * ```ts
   * import { Result, TaggedError } from "cerojs";
   *
   * class NotFound extends TaggedError("NotFound")<{ id: number }> {}
   * class Offline extends TaggedError("Offline") {}
   * declare const user: Result<{ name: string }, NotFound | Offline>;
   *
   * const response = user.match({
   *   Ok: (user) => Response.json(user),
   *   NotFound: (error) => new Response(`No user ${error.id}`, { status: 404 }),
   *   Offline: () => new Response("Try again later", { status: 503 }),
   * });
   * ```
   *
   * @example
   * Name one, and treat the rest the same
   * ```ts
   * import { Result, TaggedError } from "cerojs";
   *
   * class NotFound extends TaggedError("NotFound")<{ id: number }> {}
   * class Offline extends TaggedError("Offline") {}
   * declare const user: Result<{ name: string }, NotFound | Offline>;
   *
   * const status = user.match({
   *   Ok: () => 200,
   *   NotFound: () => 404,
   *   Unknown: (error) => {
   *     console.error(error.cause); // Offline
   *     return 500;
   *   },
   * });
   * ```
   *
   * @category matching
   */
  match<This extends AnyResult, C extends Cases<InferValue<This>, InferError<This>>>(
    this: This,
    cases: C & CheckCases<C, InferValue<This>, InferError<This>>,
  ): Output<C> {
    return (
      this.success ? dispatch("Ok", this._value, cases) : matchFailure(this._error, cases)
    ) as Output<C>;
  }

  /**
   * Do something with the error and keep the failure: a log, an alert, a metric. A success skips it.
   *
   * What `action` returns is ignored, with one exception: if it is a failed result, that failure replaces the
   * original. An `async` action makes the chain an {@link AsyncResult}. Exceptions thrown by it are not caught.
   *
   * @param action - Gets the error.
   *
   * @example
   * ```ts
   * import { Num } from "cerojs/utils";
   *
   * const cents = Num.parseFixed("12.5O", 2)
   *   .tapError((error) => console.error("Bad price", error.input))
   *   .getOrDefault(0);
   * ```
   *
   * @category observation
   */
  tapError<This extends AnyResult, R>(
    this: This,
    action: (error: InferError<This>) => R,
  ): TapErrorResult<This, R>;
  tapError(action: (error: Err) => unknown): unknown {
    if (this.success) return isAsyncFn(action) ? alreadySettled(this) : this;
    const outcome = action(this._error);
    if (isPromise(outcome)) {
      return new AsyncResult((resolve, reject) => {
        (outcome as Promise<unknown>).then(
          (settled) => resolve((tapFailure(settled) ?? this) as any),
          reject,
        );
      });
    }
    return tapFailure(outcome) ?? this;
  }

  /**
   * Do something with the value and keep it: a log, a metric, or a check that can fail. A failure skips it.
   *
   * What `action` returns is ignored, with one exception: if it is a failed result, the chain fails with it. An
   * `async` action makes the chain an {@link AsyncResult}. Exceptions thrown by it are not caught.
   *
   * @param action - Gets the value.
   *
   * @example
   * ```ts
   * import { Result, TaggedError } from "cerojs";
   *
   * class OverLimit extends TaggedError("OverLimit") {}
   * declare const amount: Result<number, "Offline">;
   * declare function checkLimit(amount: number): Result<void, OverLimit>;
   *
   * amount
   *   .tap((value) => console.log("charging", value)) // Result<number, "Offline">
   *   .tap((value) => checkLimit(value)); // Result<number, "Offline" | OverLimit>
   * ```
   *
   * @category observation
   */
  tap<This extends AnyResult, R>(
    this: This,
    action: (value: InferValue<This>) => R,
  ): TapResult<This, R>;
  tap(action: (value: Value) => unknown): unknown {
    if (!this.success) return isAsyncFn(action) ? alreadySettled(this) : this;
    const outcome = action(this._value);
    if (isPromise(outcome)) {
      return new AsyncResult((resolve, reject) => {
        (outcome as Promise<unknown>).then(
          (settled) => resolve((tapFailure(settled) ?? this) as any),
          reject,
        );
      });
    }
    return tapFailure(outcome) ?? this;
  }

  /**
   * Keep the value only if it passes a check, and fail with your error if it does not. A failure skips it.
   *
   * If the check is a type guard, the value has the narrower type after it.
   *
   * @param predicate - Whether to keep the value.
   * @param onFail - Gets the value that did not pass, and returns the error. Return the error itself, with
   * `make`, and not a result.
   *
   * @example
   * ```ts
   * import { TaggedError } from "cerojs";
   * import { Num } from "cerojs/utils";
   *
   * class TooYoung extends TaggedError("TooYoung")<{ age: number }> {}
   *
   * const age = Num.parseInteger("16").filterOrFail(
   *   (age) => age >= 18,
   *   (age) => TooYoung.make({ age }),
   * ); // Result<number, NumError | TooYoung>
   * ```
   *
   * @example
   * Narrow the type
   * ```ts
   * import type { Result } from "cerojs";
   *
   * declare const id: Result<string | null, "Offline">;
   *
   * const known = id.filterOrFail(
   *   (id) => id !== null,
   *   () => "NoId" as const,
   * ); // Result<string, "Offline" | "NoId">
   * ```
   *
   * @category transformation
   */
  filterOrFail<This extends AnyResult, Narrowed extends InferValue<This>, NewError>(
    this: This,
    predicate: (value: InferValue<This>) => value is Narrowed,
    onFail: (value: InferValue<This>) => NewError,
  ): OuterResult<Narrowed, InferError<This> | NewError>;
  filterOrFail<This extends AnyResult, NewError>(
    this: This,
    predicate: (value: InferValue<This>) => boolean,
    onFail: (value: InferValue<This>) => NewError,
  ): OuterResult<InferValue<This>, InferError<This> | NewError>;
  filterOrFail(predicate: (value: any) => boolean, onFail: (value: any) => unknown): any {
    return this.success && !predicate(this._value)
      ? ResultFactory.error(onFail(this._value))
      : this;
  }

  /**
   * Run a next step that can fail too. You get its result, with the errors of both in the type. A failure skips it.
   *
   * {@link Result.map} does this as well. `flatMap` takes only a function that returns a `Result`, so it does not
   * compile if you forget to return one. For an asynchronous step use `map`.
   *
   * @param transform - Gets the value and returns the next result.
   *
   * @example
   * ```ts
   * import { Result, TaggedError } from "cerojs";
   * import { Num } from "cerojs/utils";
   *
   * class OutOfStock extends TaggedError("OutOfStock")<{ left: number }> {}
   *
   * const reserve = (quantity: number, left = 10) =>
   *   quantity > left ? OutOfStock.fail({ left }) : Result.ok(left - quantity);
   *
   * const left = Num.parseInteger("3").flatMap((quantity) => reserve(quantity));
   * // Result<number, NumError | OutOfStock>
   * ```
   *
   * @category transformation
   */
  flatMap<This extends AnyResult, Next extends AnyOuterResult>(
    this: This,
    transform: (value: InferValue<This>) => Next,
  ): OuterResult<InferValue<Next>, InferError<This> | InferError<Next>>;
  flatMap(transform: (value: Value) => AnyOuterResult) {
    return this.success ? transform(this._value) : this;
  }

  /**
   * Change the value of a success. A failure skips it, and stays as it is.
   *
   * What `transform` returns decides what you get:
   *
   * | It returns | You get |
   * | --- | --- |
   * | A plain value | A success with it |
   * | A `Result` | That result, not one inside another |
   * | A promise or an `AsyncResult` | An {@link AsyncResult} |
   * | A generator | What its steps give, as with {@link ResultFactory.gen} |
   *
   * Exceptions thrown by `transform` are not caught. Use {@link ResultFactory.try} around code that throws.
   *
   * @param transform - Gets the value and returns the next one.
   *
   * @example
   * ```ts
   * import { Num } from "cerojs/utils";
   *
   * const euros = Num.parseFixed("12.50", 2).map((cents) => cents / 100); // Result<number, NumError>
   * ```
   *
   * @example
   * With an asynchronous step
   * ```ts
   * import type { AsyncResult } from "cerojs";
   * import { Num } from "cerojs/utils";
   *
   * declare function findUser(id: number): AsyncResult<{ name: string }, "NotFound">;
   *
   * const user = await Num.parseInteger("42").map((id) => findUser(id));
   * // Result<{ name: string }, NumError | "NotFound">
   * ```
   *
   * @category transformation
   */
  map<This extends AnyResult, ReturnType, U = Awaited<ReturnType>>(
    this: This,
    transform: (value: InferValue<This>) => ReturnType,
  ): MapResult<This, ReturnType, U> {
    return (
      this.success
        ? run(() => transform(this._value))
        : isAsyncFn(transform)
          ? alreadySettled(this)
          : this
    ) as MapResult<This, ReturnType, U>;
  }

  /**
   * Change the error of a failure. A success skips it. Use it to turn the errors of a library or a lower layer
   * into the one your caller should see.
   *
   * @param transform - Gets the error and returns the new one. Return the error itself, with `make`, and not a
   * result. Keep the original in `cause`.
   *
   * @example
   * ```ts
   * import { TaggedError } from "cerojs";
   * import { Num } from "cerojs/utils";
   *
   * class InvalidOrder extends TaggedError("InvalidOrder")<{ field: string; cause: unknown }> {}
   *
   * const quantity = Num.parseInteger("three").mapError((cause) =>
   *   InvalidOrder.make({ field: "quantity", cause }),
   * ); // Result<number, InvalidOrder>
   * ```
   *
   * @category transformation
   */
  mapError<This extends AnyResult, NewError>(
    this: This,
    transform: (error: InferError<This>) => NewError,
  ): OuterResult<InferValue<This>, NewError> {
    if (this.success) {
      return this as unknown as OuterResult<InferValue<This>, NewError>;
    }

    return ResultFactory.error(transform(this._error)) as OuterResult<InferValue<This>, NewError>;
  }

  /**
   * Turn a failure into a success, or try something else. A success skips it.
   *
   * Return a value and no error is left in the type. Return another result and only its errors are left. To
   * recover from one error, return the others as they were, with `Result.error(error)`.
   *
   * It takes the same kinds of functions as {@link Result.map}: asynchronous ones give an {@link AsyncResult}.
   * Exceptions thrown by `onFailure` are not caught.
   *
   * @param onFailure - Gets the error, and returns a value or another result.
   *
   * @example
   * ```ts
   * import { Result, TaggedError } from "cerojs";
   *
   * class NotCached extends TaggedError("NotCached") {}
   * class Offline extends TaggedError("Offline") {}
   * declare function readCache(key: string): Result<string, NotCached>;
   * declare function readDisk(key: string): Result<string, Offline>;
   *
   * readCache("theme").recover(() => "light"); // Result<string, never>
   * readCache("theme").recover(() => readDisk("theme")); // Result<string, Offline>
   * ```
   *
   * @example
   * Recover from one error, and keep the rest
   * ```ts
   * import { Result, TaggedError } from "cerojs";
   *
   * class NotFound extends TaggedError("NotFound") {}
   * class Offline extends TaggedError("Offline") {}
   * declare const theme: Result<string, NotFound | Offline>;
   *
   * const known = theme.recover((error) =>
   *   NotFound.is(error) ? Result.ok("light") : Result.error(error),
   * ); // Result<string, Offline>
   * ```
   *
   * @category recovery
   */
  recover<This extends AnyResult, ReturnType, U = Awaited<ReturnType>>(
    this: This,
    onFailure: (error: InferError<This>) => ReturnType,
  ): RecoverResult<This, ReturnType, U> {
    return (
      this.success
        ? isAsyncFn(onFailure)
          ? alreadySettled(this)
          : this
        : run(() => onFailure(this._error))
    ) as RecoverResult<This, ReturnType, U>;
  }

  /**
   * Text for a log, such as `Result.ok(42)`. To send a result somewhere use {@link ResultFactory.serialize}.
   *
   * @category conversion
   */
  toString(): string {
    if (this.success) {
      return `Result.ok(${this._value})`;
    }

    return `Result.error(${this.error})`;
  }
}

/** Constructors, guards and combinators available through the public `Result` value. */
export class ResultFactory {
  /* c8 ignore next */
  private constructor() {}

  /**
   * A success with nothing to give back, for a function that returns `Result<void, E>`.
   *
   * @category construction
   */
  static ok(): OuterResult.Ok<void>;
  /**
   * A success with a value.
   *
   * @example
   * ```ts
   * import { Result } from "cerojs";
   *
   * const doubled = Result.ok(21).map((n) => n * 2);
   * console.log(doubled.value); // 42
   * ```
   *
   * @category construction
   */
  static ok<Value>(value: Value): OuterResult.Ok<Value>;
  static ok(value?: unknown) {
    return new Result(value, undefined);
  }

  /**
   * A failure with some text as its error. The type is the exact text, so `"NotFound"` and not `string`.
   *
   * @category construction
   */
  static error<const Err extends string>(error: Err): OuterResult.Error<Err>;
  /**
   * A failure with an error that you already have. For a new one, `Missing.fail({ id })` is shorter.
   *
   * Do not pass `undefined`: a result without an error is a success.
   *
   * @example
   * ```ts
   * import { Result, TaggedError } from "cerojs";
   *
   * class Missing extends TaggedError("Missing")<{ id: string }> {}
   * const missing = Missing.make({ id: "42" });
   * const failure = Result.error(missing);
   * console.log(failure.error.id); // "42"
   * ```
   *
   * @category construction
   */
  static error<Err>(error: Err): OuterResult.Error<Err>;
  static error<Err>(error: Err): OuterResult.Error<Err> {
    return new Result(undefined as never, error);
  }

  /**
   * Turn a result into a plain object, to return it from a Durable Object or service binding, or to
   * store or send it as JSON. {@link ResultFactory.deserialize} turns it back into a result.
   *
   * The error keeps its tag, fields and message. Its `cause` and stack are dropped, so log them where
   * the failure happened. The value and the fields must be data the boundary can carry.
   *
   * A value of a `TaggedClass` or `TaggedEnum` is not. Send its data, and make it again on the other side:
   * `Result.serialize(plan.map(value => ({ ...value })))`, and `Result.deserialize(reply, [NotFound]).flatMap(Plan.from)`.
   * With the value itself, `deserialize` does not compile. One deeper inside the value, or in a field of the error,
   * is not checked.
   *
   * @example
   * ```ts
   * import { Result, TaggedError } from "cerojs";
   *
   * class SeriesTaken extends TaggedError("SeriesTaken")<{ next: number }> {}
   * declare function reserve(n: number): Result<number, SeriesTaken>;
   *
   * // In the Durable Object
   * const reply = Result.serialize(reserve(7)); // { ok: false, error: { _tag: "SeriesTaken", next: 9 } }
   * // In the caller
   * const result = Result.deserialize(reply, [SeriesTaken]); // Result<number, SeriesTaken | DeserializeError>
   * ```
   *
   * @category conversion
   */
  static serialize<R extends OuterResult<any, AnyTaggedError>>(
    result: R,
  ): Reply<InferValue<R>, InferError<R>["_tag"]> {
    return (
      result.ok ? { ok: true, value: result.value } : { ok: false, error: toFields(result.error) }
    ) as Reply<InferValue<R>, InferError<R>["_tag"]>;
  }

  /**
   * Turn what {@link ResultFactory.serialize} returned back into a result, with real instances of your
   * error classes. A tag without a class in `errors` does not compile.
   *
   * It checks the shape, not the value or the fields, so use it between Workers you deploy. Validate
   * anything else with `Schema`.
   *
   * If the data is not a serialized result, or its error is not in `errors`, it is a `DeserializeError`: the two
   * sides disagree, for example during a deploy.
   *
   * @param errors - The classes of the errors the result can fail with.
   *
   * @category conversion
   */
  static deserialize<Value, Tag extends string, const Classes extends readonly ErrorClass[]>(
    data: Serialized<Value, Tag>,
    errors: Classes & CoversTags<Tag, Classes>,
  ): OuterResult<Value, ErrorOf<Tag, Classes> | DeserializeError> {
    if (data?.ok === true) return ResultFactory.ok(data.value) as OuterResult<Value, never>;
    const tag = data?.ok === false ? data.error?._tag : undefined;
    if (typeof tag !== "string")
      return ResultFactory.error(
        DeserializeError.make({ message: "This is not a serialized result", tag: undefined }),
      ) as unknown as OuterResult<never, ErrorOf<Tag, Classes> | DeserializeError>;
    const Class = (errors as Classes).find((errorClass) => errorClass._tag === tag);
    if (!Class)
      return ResultFactory.error(
        DeserializeError.make({ message: `There is no class for the error ${tag}`, tag }),
      ) as unknown as OuterResult<never, ErrorOf<Tag, Classes> | DeserializeError>;
    const error = ResultFactory.try(
      () => rebuild(Class, data.error),
      (cause: unknown) =>
        DeserializeError.make({ message: `The data is not that of a ${tag}`, tag, cause }),
    );
    return (error.ok ? ResultFactory.error(error.value) : error) as OuterResult<
      never,
      ErrorOf<Tag, Classes> | DeserializeError
    >;
  }

  /**
   * Whether a value is a `Result`. An `AsyncResult` is not one until you `await` it.
   *
   * @category inspection
   */
  static isResult(possibleResult: unknown): possibleResult is AnyOuterResult {
    return hasBrand(possibleResult, "Result");
  }

  /**
   * Whether a value is an `AsyncResult`. Any other promise is not, even one that holds a `Result`.
   *
   * @category inspection
   */
  static isAsyncResult(possibleAsyncResult: unknown): possibleAsyncResult is AnyAsyncResult {
    return hasBrand(possibleAsyncResult, "AsyncResult");
  }

  /**
   * Combine a list of results into one: a tuple of every value, or the first failure in list order.
   * Takes results, async results and promises of results. With any of the last two it returns an
   * {@link AsyncResult}, which waits for the whole list, so nothing is still running once it settles.
   *
   * @example
   * ```ts
   * import { Result, type AsyncResult } from "cerojs";
   *
   * declare function getUser(id: number): AsyncResult<{ name: string }, "NoUser">;
   * declare function getOrders(id: number): AsyncResult<number[], "Offline">;
   *
   * const load = Result.fn("load")(async function* (id: number) {
   *   const [user, orders] = yield* Result.all([getUser(id), getOrders(id)]);
   *   return `${user.name}: ${orders.length}`;
   * }); // AsyncResult<string, "NoUser" | "Offline">
   *
   * const users = Result.all([1, 2, 3].map(getUser)); // AsyncResult<{ name: string }[], "NoUser">
   * ```
   *
   * @category composition
   */
  static all<Items extends readonly Combinable[] | []>(items: Items): AllResult<Items> {
    const combine = (results: readonly AnyOuterResult[]) =>
      results.find((result) => !result.ok) ??
      ResultFactory.ok(results.map((result) => result.value));
    return (
      items.some(isPromise)
        ? fromPromise(Promise.all(items).then(combine))
        : combine(items as readonly AnyOuterResult[])
    ) as AllResult<Items>;
  }

  /**
   * Run code that throws, and get a result. It is the only function that catches, for exceptions and for promises
   * that reject. With a promise you get an {@link AsyncResult}.
   *
   * `transform` turns what was caught into your error. Without it you get the `Error` that was thrown, or a new one
   * with the original in `cause` if it was something else. Its type is `Error`, which tells your caller little.
   *
   * Put only the call that throws inside. A bug in the rest of the function would look like a failure too.
   * If the code returns a `Result`, you get that one, not one inside another.
   *
   * @param fn - The code that can throw.
   * @param transform - Gets what was thrown, as `unknown`, and returns your error. Keep the original in `cause`.
   *
   * @example
   * ```ts
   * import { Result, TaggedError } from "cerojs";
   *
   * class InvalidPattern extends TaggedError("InvalidPattern")<{ cause: unknown }> {}
   *
   * const compile = (pattern: string) =>
   *   Result.try(
   *     () => new RegExp(pattern),
   *     (cause) => InvalidPattern.make({ cause }),
   *   ); // (pattern: string) => Result<RegExp, InvalidPattern>
   * ```
   *
   * @example
   * With a promise
   * ```ts
   * import { Result, TaggedError } from "cerojs";
   *
   * class CardDeclined extends TaggedError("CardDeclined")<{ cause: unknown }> {}
   * declare const bank: { charge(cents: number): Promise<{ id: string }> };
   *
   * const charge = (cents: number) =>
   *   Result.try(
   *     () => bank.charge(cents),
   *     (cause) => CardDeclined.make({ cause }),
   *   ); // (cents: number) => AsyncResult<{ id: string }, CardDeclined>
   * ```
   *
   * @category construction
   */
  static try<R extends Generator | AsyncGenerator>(
    fn: () => R,
  ): IfGeneratorAsync<
    R,
    AsyncResult<InferGeneratorReturn<R>, InferGeneratorError<R> | NativeError>,
    OuterResult<InferGeneratorReturn<R>, InferGeneratorError<R> | NativeError>
  >;
  /**
   * Run code that throws, and get a result. It is the only function that catches, for exceptions and for promises
   * that reject. With a promise you get an {@link AsyncResult}.
   *
   * `transform` turns what was caught into your error. Without it you get the `Error` that was thrown, or a new one
   * with the original in `cause` if it was something else. Its type is `Error`, which tells your caller little.
   *
   * Put only the call that throws inside. A bug in the rest of the function would look like a failure too.
   * If the code returns a `Result`, you get that one, not one inside another.
   *
   * @param fn - The code that can throw.
   * @param transform - Gets what was thrown, as `unknown`, and returns your error. Keep the original in `cause`.
   *
   * @example
   * ```ts
   * import { Result, TaggedError } from "cerojs";
   *
   * class InvalidPattern extends TaggedError("InvalidPattern")<{ cause: unknown }> {}
   *
   * const compile = (pattern: string) =>
   *   Result.try(
   *     () => new RegExp(pattern),
   *     (cause) => InvalidPattern.make({ cause }),
   *   ); // (pattern: string) => Result<RegExp, InvalidPattern>
   * ```
   *
   * @example
   * With a promise
   * ```ts
   * import { Result, TaggedError } from "cerojs";
   *
   * class CardDeclined extends TaggedError("CardDeclined")<{ cause: unknown }> {}
   * declare const bank: { charge(cents: number): Promise<{ id: string }> };
   *
   * const charge = (cents: number) =>
   *   Result.try(
   *     () => bank.charge(cents),
   *     (cause) => CardDeclined.make({ cause }),
   *   ); // (cents: number) => AsyncResult<{ id: string }, CardDeclined>
   * ```
   *
   * @category construction
   */
  static try<R extends Generator | AsyncGenerator, ErrorType extends AnyValue>(
    fn: () => R,
    transform: (error: unknown) => ErrorType,
  ): IfGeneratorAsync<
    R,
    AsyncResult<InferGeneratorReturn<R>, InferGeneratorError<R> | ErrorType>,
    OuterResult<InferGeneratorReturn<R>, InferGeneratorError<R> | ErrorType>
  >;
  /**
   * Run code that throws, and get a result. It is the only function that catches, for exceptions and for promises
   * that reject. With a promise you get an {@link AsyncResult}.
   *
   * `transform` turns what was caught into your error. Without it you get the `Error` that was thrown, or a new one
   * with the original in `cause` if it was something else. Its type is `Error`, which tells your caller little.
   *
   * Put only the call that throws inside. A bug in the rest of the function would look like a failure too.
   * If the code returns a `Result`, you get that one, not one inside another.
   *
   * @param fn - The code that can throw.
   * @param transform - Gets what was thrown, as `unknown`, and returns your error. Keep the original in `cause`.
   *
   * @example
   * ```ts
   * import { Result, TaggedError } from "cerojs";
   *
   * class InvalidPattern extends TaggedError("InvalidPattern")<{ cause: unknown }> {}
   *
   * const compile = (pattern: string) =>
   *   Result.try(
   *     () => new RegExp(pattern),
   *     (cause) => InvalidPattern.make({ cause }),
   *   ); // (pattern: string) => Result<RegExp, InvalidPattern>
   * ```
   *
   * @example
   * With a promise
   * ```ts
   * import { Result, TaggedError } from "cerojs";
   *
   * class CardDeclined extends TaggedError("CardDeclined")<{ cause: unknown }> {}
   * declare const bank: { charge(cents: number): Promise<{ id: string }> };
   *
   * const charge = (cents: number) =>
   *   Result.try(
   *     () => bank.charge(cents),
   *     (cause) => CardDeclined.make({ cause }),
   *   ); // (cents: number) => AsyncResult<{ id: string }, CardDeclined>
   * ```
   *
   * @category construction
   */
  static try<Fn extends AnyAsyncFunction<AnyResult>, R = Awaited<ReturnType<Fn>>>(
    fn: Fn,
  ): AsyncResult<InferValue<R>, InferError<R> | NativeError>;
  /**
   * Run code that throws, and get a result. It is the only function that catches, for exceptions and for promises
   * that reject. With a promise you get an {@link AsyncResult}.
   *
   * `transform` turns what was caught into your error. Without it you get the `Error` that was thrown, or a new one
   * with the original in `cause` if it was something else. Its type is `Error`, which tells your caller little.
   *
   * Put only the call that throws inside. A bug in the rest of the function would look like a failure too.
   * If the code returns a `Result`, you get that one, not one inside another.
   *
   * @param fn - The code that can throw.
   * @param transform - Gets what was thrown, as `unknown`, and returns your error. Keep the original in `cause`.
   *
   * @example
   * ```ts
   * import { Result, TaggedError } from "cerojs";
   *
   * class InvalidPattern extends TaggedError("InvalidPattern")<{ cause: unknown }> {}
   *
   * const compile = (pattern: string) =>
   *   Result.try(
   *     () => new RegExp(pattern),
   *     (cause) => InvalidPattern.make({ cause }),
   *   ); // (pattern: string) => Result<RegExp, InvalidPattern>
   * ```
   *
   * @example
   * With a promise
   * ```ts
   * import { Result, TaggedError } from "cerojs";
   *
   * class CardDeclined extends TaggedError("CardDeclined")<{ cause: unknown }> {}
   * declare const bank: { charge(cents: number): Promise<{ id: string }> };
   *
   * const charge = (cents: number) =>
   *   Result.try(
   *     () => bank.charge(cents),
   *     (cause) => CardDeclined.make({ cause }),
   *   ); // (cents: number) => AsyncResult<{ id: string }, CardDeclined>
   * ```
   *
   * @category construction
   */
  static try<Fn extends AnyFunction<AnyResult>, R = ReturnType<Fn>>(
    fn: Fn,
  ): OuterResult<InferValue<R>, InferError<R> | NativeError>;
  /**
   * Run code that throws, and get a result. It is the only function that catches, for exceptions and for promises
   * that reject. With a promise you get an {@link AsyncResult}.
   *
   * `transform` turns what was caught into your error. Without it you get the `Error` that was thrown, or a new one
   * with the original in `cause` if it was something else. Its type is `Error`, which tells your caller little.
   *
   * Put only the call that throws inside. A bug in the rest of the function would look like a failure too.
   * If the code returns a `Result`, you get that one, not one inside another.
   *
   * @param fn - The code that can throw.
   * @param transform - Gets what was thrown, as `unknown`, and returns your error. Keep the original in `cause`.
   *
   * @example
   * ```ts
   * import { Result, TaggedError } from "cerojs";
   *
   * class InvalidPattern extends TaggedError("InvalidPattern")<{ cause: unknown }> {}
   *
   * const compile = (pattern: string) =>
   *   Result.try(
   *     () => new RegExp(pattern),
   *     (cause) => InvalidPattern.make({ cause }),
   *   ); // (pattern: string) => Result<RegExp, InvalidPattern>
   * ```
   *
   * @example
   * With a promise
   * ```ts
   * import { Result, TaggedError } from "cerojs";
   *
   * class CardDeclined extends TaggedError("CardDeclined")<{ cause: unknown }> {}
   * declare const bank: { charge(cents: number): Promise<{ id: string }> };
   *
   * const charge = (cents: number) =>
   *   Result.try(
   *     () => bank.charge(cents),
   *     (cause) => CardDeclined.make({ cause }),
   *   ); // (cents: number) => AsyncResult<{ id: string }, CardDeclined>
   * ```
   *
   * @category construction
   */
  static try<ReturnType extends AnyPromise>(
    fn: () => ReturnType,
  ): AsyncResult<Awaited<ReturnType>, NativeError>;
  /**
   * Run code that throws, and get a result. It is the only function that catches, for exceptions and for promises
   * that reject. With a promise you get an {@link AsyncResult}.
   *
   * `transform` turns what was caught into your error. Without it you get the `Error` that was thrown, or a new one
   * with the original in `cause` if it was something else. Its type is `Error`, which tells your caller little.
   *
   * Put only the call that throws inside. A bug in the rest of the function would look like a failure too.
   * If the code returns a `Result`, you get that one, not one inside another.
   *
   * @param fn - The code that can throw.
   * @param transform - Gets what was thrown, as `unknown`, and returns your error. Keep the original in `cause`.
   *
   * @example
   * ```ts
   * import { Result, TaggedError } from "cerojs";
   *
   * class InvalidPattern extends TaggedError("InvalidPattern")<{ cause: unknown }> {}
   *
   * const compile = (pattern: string) =>
   *   Result.try(
   *     () => new RegExp(pattern),
   *     (cause) => InvalidPattern.make({ cause }),
   *   ); // (pattern: string) => Result<RegExp, InvalidPattern>
   * ```
   *
   * @example
   * With a promise
   * ```ts
   * import { Result, TaggedError } from "cerojs";
   *
   * class CardDeclined extends TaggedError("CardDeclined")<{ cause: unknown }> {}
   * declare const bank: { charge(cents: number): Promise<{ id: string }> };
   *
   * const charge = (cents: number) =>
   *   Result.try(
   *     () => bank.charge(cents),
   *     (cause) => CardDeclined.make({ cause }),
   *   ); // (cents: number) => AsyncResult<{ id: string }, CardDeclined>
   * ```
   *
   * @category construction
   */
  static try<ReturnType>(fn: () => ReturnType): OuterResult<ReturnType, NativeError>;
  /**
   * Run code that throws, and get a result. It is the only function that catches, for exceptions and for promises
   * that reject. With a promise you get an {@link AsyncResult}.
   *
   * `transform` turns what was caught into your error. Without it you get the `Error` that was thrown, or a new one
   * with the original in `cause` if it was something else. Its type is `Error`, which tells your caller little.
   *
   * Put only the call that throws inside. A bug in the rest of the function would look like a failure too.
   * If the code returns a `Result`, you get that one, not one inside another.
   *
   * @param fn - The code that can throw.
   * @param transform - Gets what was thrown, as `unknown`, and returns your error. Keep the original in `cause`.
   *
   * @example
   * ```ts
   * import { Result, TaggedError } from "cerojs";
   *
   * class InvalidPattern extends TaggedError("InvalidPattern")<{ cause: unknown }> {}
   *
   * const compile = (pattern: string) =>
   *   Result.try(
   *     () => new RegExp(pattern),
   *     (cause) => InvalidPattern.make({ cause }),
   *   ); // (pattern: string) => Result<RegExp, InvalidPattern>
   * ```
   *
   * @example
   * With a promise
   * ```ts
   * import { Result, TaggedError } from "cerojs";
   *
   * class CardDeclined extends TaggedError("CardDeclined")<{ cause: unknown }> {}
   * declare const bank: { charge(cents: number): Promise<{ id: string }> };
   *
   * const charge = (cents: number) =>
   *   Result.try(
   *     () => bank.charge(cents),
   *     (cause) => CardDeclined.make({ cause }),
   *   ); // (cents: number) => AsyncResult<{ id: string }, CardDeclined>
   * ```
   *
   * @category construction
   */
  static try<R extends AnyResult, E extends AnyValue>(
    fn: () => Promise<R>,
    transform: (error: unknown) => E,
  ): AsyncResult<InferValue<R>, InferError<R> | E>;
  /**
   * Run code that throws, and get a result. It is the only function that catches, for exceptions and for promises
   * that reject. With a promise you get an {@link AsyncResult}.
   *
   * `transform` turns what was caught into your error. Without it you get the `Error` that was thrown, or a new one
   * with the original in `cause` if it was something else. Its type is `Error`, which tells your caller little.
   *
   * Put only the call that throws inside. A bug in the rest of the function would look like a failure too.
   * If the code returns a `Result`, you get that one, not one inside another.
   *
   * @param fn - The code that can throw.
   * @param transform - Gets what was thrown, as `unknown`, and returns your error. Keep the original in `cause`.
   *
   * @example
   * ```ts
   * import { Result, TaggedError } from "cerojs";
   *
   * class InvalidPattern extends TaggedError("InvalidPattern")<{ cause: unknown }> {}
   *
   * const compile = (pattern: string) =>
   *   Result.try(
   *     () => new RegExp(pattern),
   *     (cause) => InvalidPattern.make({ cause }),
   *   ); // (pattern: string) => Result<RegExp, InvalidPattern>
   * ```
   *
   * @example
   * With a promise
   * ```ts
   * import { Result, TaggedError } from "cerojs";
   *
   * class CardDeclined extends TaggedError("CardDeclined")<{ cause: unknown }> {}
   * declare const bank: { charge(cents: number): Promise<{ id: string }> };
   *
   * const charge = (cents: number) =>
   *   Result.try(
   *     () => bank.charge(cents),
   *     (cause) => CardDeclined.make({ cause }),
   *   ); // (cents: number) => AsyncResult<{ id: string }, CardDeclined>
   * ```
   *
   * @category construction
   */
  static try<R extends AnyResult, E extends AnyValue>(
    fn: () => R,
    transform: (error: unknown) => E,
  ): OuterResult<InferValue<R>, InferError<R> | E>;
  /**
   * Run code that throws, and get a result. It is the only function that catches, for exceptions and for promises
   * that reject. With a promise you get an {@link AsyncResult}.
   *
   * `transform` turns what was caught into your error. Without it you get the `Error` that was thrown, or a new one
   * with the original in `cause` if it was something else. Its type is `Error`, which tells your caller little.
   *
   * Put only the call that throws inside. A bug in the rest of the function would look like a failure too.
   * If the code returns a `Result`, you get that one, not one inside another.
   *
   * @param fn - The code that can throw.
   * @param transform - Gets what was thrown, as `unknown`, and returns your error. Keep the original in `cause`.
   *
   * @example
   * ```ts
   * import { Result, TaggedError } from "cerojs";
   *
   * class InvalidPattern extends TaggedError("InvalidPattern")<{ cause: unknown }> {}
   *
   * const compile = (pattern: string) =>
   *   Result.try(
   *     () => new RegExp(pattern),
   *     (cause) => InvalidPattern.make({ cause }),
   *   ); // (pattern: string) => Result<RegExp, InvalidPattern>
   * ```
   *
   * @example
   * With a promise
   * ```ts
   * import { Result, TaggedError } from "cerojs";
   *
   * class CardDeclined extends TaggedError("CardDeclined")<{ cause: unknown }> {}
   * declare const bank: { charge(cents: number): Promise<{ id: string }> };
   *
   * const charge = (cents: number) =>
   *   Result.try(
   *     () => bank.charge(cents),
   *     (cause) => CardDeclined.make({ cause }),
   *   ); // (cents: number) => AsyncResult<{ id: string }, CardDeclined>
   * ```
   *
   * @category construction
   */
  static try<ReturnType extends AnyPromise, ErrorType extends AnyValue>(
    fn: () => ReturnType,
    transform: (error: unknown) => ErrorType,
  ): AsyncResult<Awaited<ReturnType>, ErrorType>;
  /**
   * Run code that throws, and get a result. It is the only function that catches, for exceptions and for promises
   * that reject. With a promise you get an {@link AsyncResult}.
   *
   * `transform` turns what was caught into your error. Without it you get the `Error` that was thrown, or a new one
   * with the original in `cause` if it was something else. Its type is `Error`, which tells your caller little.
   *
   * Put only the call that throws inside. A bug in the rest of the function would look like a failure too.
   * If the code returns a `Result`, you get that one, not one inside another.
   *
   * @param fn - The code that can throw.
   * @param transform - Gets what was thrown, as `unknown`, and returns your error. Keep the original in `cause`.
   *
   * @example
   * ```ts
   * import { Result, TaggedError } from "cerojs";
   *
   * class InvalidPattern extends TaggedError("InvalidPattern")<{ cause: unknown }> {}
   *
   * const compile = (pattern: string) =>
   *   Result.try(
   *     () => new RegExp(pattern),
   *     (cause) => InvalidPattern.make({ cause }),
   *   ); // (pattern: string) => Result<RegExp, InvalidPattern>
   * ```
   *
   * @example
   * With a promise
   * ```ts
   * import { Result, TaggedError } from "cerojs";
   *
   * class CardDeclined extends TaggedError("CardDeclined")<{ cause: unknown }> {}
   * declare const bank: { charge(cents: number): Promise<{ id: string }> };
   *
   * const charge = (cents: number) =>
   *   Result.try(
   *     () => bank.charge(cents),
   *     (cause) => CardDeclined.make({ cause }),
   *   ); // (cents: number) => AsyncResult<{ id: string }, CardDeclined>
   * ```
   *
   * @category construction
   */
  static try<ReturnType, ErrorType extends AnyValue>(
    fn: () => ReturnType,
    transform: (error: unknown) => ErrorType,
  ): OuterResult<ReturnType, ErrorType>;
  static try(fn: AnyFunction | AnyAsyncFunction, transform?: (error: unknown) => any) {
    try {
      const returnValue = fn();

      if (isGenerator(returnValue)) {
        return runGenerator(returnValue);
      }

      if (isAsyncGenerator(returnValue)) {
        const asyncResult = runGenerator(returnValue) as AnyAsyncResult;
        return fromPromiseCatching(asyncResult, transform);
      }

      if (isPromise(returnValue)) {
        return fromPromiseCatching(returnValue, transform);
      }

      return ResultFactory.isResult(returnValue) ? returnValue : ResultFactory.ok(returnValue);
    } catch (caughtError: unknown) {
      return ResultFactory.error(caught(caughtError, transform));
    }
  }

  /**
   * Run an `async` function that returns a result, and get an {@link AsyncResult}: you can chain on it without an
   * `await` first. A plain value becomes a success.
   *
   * It does not catch: if the promise rejects, so does the `AsyncResult`. For code that throws use
   * {@link ResultFactory.try}.
   *
   * @param fn - Returns a promise of a value or of a result.
   *
   * @example
   * ```ts
   * import { Result, TaggedError } from "cerojs";
   *
   * class NotFound extends TaggedError("NotFound")<{ id: string }> {}
   * declare const db: { find(id: string): Promise<{ name: string } | undefined> };
   *
   * const findUser = (id: string) =>
   *   Result.fromAsync(async () => {
   *     const user = await db.find(id);
   *     return user ? Result.ok(user) : NotFound.fail({ id });
   *   }); // (id: string) => AsyncResult<{ name: string }, NotFound>
   * ```
   *
   * @category conversion
   */
  static fromAsync<T>(fn: () => Promise<T>): AsyncResult<ExtractValue<T>, ExtractError<T>>;
  /**
   * The same, for a promise that you already have.
   *
   * @param value - A promise of a value or of a result.
   *
   * @example
   * ```ts
   * import { Result } from "cerojs";
   *
   * declare function loadCount(): Promise<Result<number, "Offline">>;
   *
   * const doubled = Result.fromAsync(loadCount()).map((count) => count * 2); // AsyncResult<number, "Offline">
   * ```
   *
   * @category conversion
   */
  static fromAsync<T>(value: Promise<T>): AsyncResult<ExtractValue<T>, ExtractError<T>>;
  static fromAsync(valueOrFn: AnyPromise | AnyAsyncFunction) {
    return run(typeof valueOrFn === "function" ? valueOrFn : () => valueOrFn);
  }

  /**
   * Run several steps now, and get one result. `yield*` takes the value out of a step, or stops there with its
   * failure. What you return becomes the success.
   *
   * With `async function*` you get an {@link AsyncResult}. To define a function that you call later, use
   * {@link ResultFactory.fn}, which also takes arguments.
   *
   * @param fn - The generator with the steps.
   *
   * @example
   * ```ts
   * import { Result, type AsyncResult } from "cerojs";
   *
   * declare function findOrder(id: string): AsyncResult<{ ship(): Result<Date, "AlreadyShipped"> }, "NotFound">;
   *
   * const shipped = Result.gen(async function* () {
   *   const order = yield* findOrder("123"); // waits, no `await` needed
   *   const arrival = yield* order.ship();
   *   return arrival.toISOString();
   * }); // AsyncResult<string, "NotFound" | "AlreadyShipped">
   * ```
   *
   * @category composition
   */
  static gen<T extends Generator | AsyncGenerator>(
    fn: () => T,
  ): IfGeneratorAsync<
    T,
    AsyncResult<InferGeneratorReturn<T>, InferGeneratorError<T>>,
    OuterResult<InferGeneratorReturn<T>, InferGeneratorError<T>>
  >;
  /**
   * In a method, pass `this` first. A generator has its own, since there is no arrow function for it.
   *
   * @param self - What `this` is in the generator.
   *
   * @example
   * ```ts
   * import { Result } from "cerojs";
   * import { Num } from "cerojs/utils";
   *
   * class Cart {
   *   taxPercent = 21;
   *
   *   tax(price: string) {
   *     return Result.gen(this, function* () {
   *       const cents = yield* Num.parseFixed(price, 2);
   *       return Math.round((cents * this.taxPercent) / 100);
   *     });
   *   }
   * }
   * ```
   *
   * @category composition
   */
  static gen<T extends Generator | AsyncGenerator, This>(
    self: This,
    fn: (this: This) => T,
  ): IfGeneratorAsync<
    T,
    AsyncResult<InferGeneratorReturn<T>, InferGeneratorError<T>>,
    OuterResult<InferGeneratorReturn<T>, InferGeneratorError<T>>
  >;
  /**
   * Run an existing generator, stopping at the first delegated failure.
   *
   * @category composition
   */
  static gen<T extends Generator | AsyncGenerator>(
    generator: T,
  ): IfGeneratorAsync<
    T,
    AsyncResult<InferGeneratorReturn<T>, InferGeneratorError<T>>,
    OuterResult<InferGeneratorReturn<T>, InferGeneratorError<T>>
  >;
  static gen<T extends Generator | AsyncGenerator>(generatorOrSelfOrFn: unknown, fn?: () => T) {
    const it =
      isGenerator(generatorOrSelfOrFn) || isAsyncGenerator(generatorOrSelfOrFn)
        ? generatorOrSelfOrFn
        : typeof generatorOrSelfOrFn === "function"
          ? generatorOrSelfOrFn()
          : fn?.apply(generatorOrSelfOrFn);
    return runGenerator(it);
  }

  /**
   * Define a function that can fail. The type collects the errors of every step and every `return` in one
   * `Result<Value, Err>`, so there is no list to write.
   *
   * | The body is | Take a value out with | Fail with | Succeed with |
   * | --- | --- | --- | --- |
   * | A generator, for several steps | `yield*`, which stops at a failure | `return yield* Missing.make({ id })` | `return value` |
   * | A plain function, for a check or two | `if (!step.ok) return step` | `return Missing.fail({ id })` | `return Result.ok(value)` |
   *
   * `make` gives the error alone, and `yield*` stops with it. `fail` gives a failed result, ready to return. In a
   * generator, `return Missing.make({ id })` without `yield*` is a success with the error as its value.
   * [Errors](/cerojs/docs/errors#make-or-fail) explains the difference.
   *
   * An `async` body of either kind makes the function return an {@link AsyncResult}.
   *
   * It does not catch what the body throws. Use {@link ResultFactory.try} around code that does.
   *
   * The name is the `name` of the function, and `this.name` in the body, for messages and logs. An arrow function
   * has no `this` of its own. Without a name it is the one of the body.
   *
   * @example
   * ```ts
   * import { Result, TaggedError } from "cerojs";
   * import { Num } from "cerojs/utils";
   *
   * class DivisionByZero extends TaggedError("DivisionByZero") {}
   *
   * const divide = Result.fn("divide")(function* (a: string, b: string) {
   *   const top = yield* Num.parse(a);
   *   const bottom = yield* Num.parse(b);
   *   if (bottom === 0) return yield* DivisionByZero.make();
   *   return top / bottom;
   * }); // (a: string, b: string) => Result<number, NumError | DivisionByZero>
   * ```
   *
   * @example
   * With a plain function
   * ```ts
   * import { Result, TaggedError } from "cerojs";
   *
   * class OutOfStock extends TaggedError("OutOfStock")<{ left: number }> {}
   *
   * const reserve = Result.fn("reserve")((quantity: number, left: number) => {
   *   if (quantity > left) return OutOfStock.fail({ left });
   *   return Result.ok(left - quantity);
   * }); // (quantity: number, left: number) => Result<number, OutOfStock>
   * ```
   *
   * @example
   * With an `async` function
   * ```ts
   * import { Result, TaggedError } from "cerojs";
   *
   * class NotFound extends TaggedError("NotFound")<{ id: number }> {}
   * declare const db: { find(id: number): Promise<{ name: string } | undefined> };
   *
   * const findUser = Result.fn("findUser")(async (id: number) => {
   *   const user = await db.find(id);
   *   return user ? Result.ok(user) : NotFound.fail({ id });
   * }); // (id: number) => AsyncResult<{ name: string }, NotFound>
   * ```
   *
   * @category composition
   */
  static fn<Args extends unknown[], T extends FnBody>(
    body: (this: { readonly name: string }, ...args: Args) => T,
  ): FnResult<Args, T>;
  static fn(
    name: string,
  ): <Args extends unknown[], T extends FnBody>(
    body: (this: { readonly name: string }, ...args: Args) => T,
  ) => FnResult<Args, T>;
  static fn(nameOrBody: string | ((...args: any[]) => FnBody)): any {
    const define =
      (name: string | undefined) =>
      (body: (this: { readonly name: string }, ...args: any[]) => FnBody) => {
        const context = Object.freeze({ name: name ?? body.name });
        const wrapped = (...args: unknown[]) => run(() => body.apply(context, args));
        Object.defineProperty(wrapped, "name", { value: context.name, configurable: true });
        return wrapped;
      };
    return typeof nameOrBody === "string" ? define(nameOrBody) : define(undefined)(nameOrBody);
  }

  /**
   * @internal
   */
  static [Symbol.hasInstance](instance: unknown): boolean {
    return ResultFactory.isResult(instance);
  }
}
