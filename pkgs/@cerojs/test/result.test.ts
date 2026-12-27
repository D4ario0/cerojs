import { assertOk, assertError } from "./support/assert.ts";
import { describe, expect, expectTypeOf, it, vi } from "vite-plus/test";
import { AsyncResult, Result, TaggedError } from "cerojs";

class CustomError extends Error {}

class ErrorA extends Error {
  readonly type = "a";
}

class ErrorB extends Error {
  readonly type = "b";
}

const errorA = new ErrorA("some error");

const asyncOk = <Value>(value: Value): AsyncResult<Value, never> =>
  Result.fromAsync(async () => Result.ok(value)) as AsyncResult<Value, never>;
const asyncError = <Err>(error: Err): AsyncResult<never, Err> =>
  Result.fromAsync(async () => Result.error(error)) as AsyncResult<never, Err>;

const sleep = () => new Promise((resolve) => setTimeout(resolve, 10));

describe("Result", () => {
  describe("Result.isResult", () => {
    it("checks whether an object is a instance of Result", () => {
      const result = Result.ok(42);

      const possibleResult = result as Result<number, ErrorA> | Date;

      expect(Result.isResult(possibleResult)).toBe(true);

      if (Result.isResult(possibleResult)) {
        expectTypeOf(possibleResult).toEqualTypeOf<Result<number, ErrorA>>();
      }
    });
  });

  describe("Result.isAsyncResult", () => {
    it("checks whether an object is a instance of AsyncResult", () => {
      const result = Result.fromAsync(Promise.resolve(42));

      const possibleResult = result as AsyncResult<number, ErrorA> | Date;

      expect(Result.isAsyncResult(possibleResult)).toBe(true);

      if (Result.isAsyncResult(possibleResult)) {
        expectTypeOf(possibleResult).toEqualTypeOf<AsyncResult<number, ErrorA>>();
      }
    });
  });

  describe("Result.ok", () => {
    it("encapsulates a successful value", () => {
      const myResult: Result<number, ErrorA> = Result.ok(42);

      expect(myResult.value).toBe(42);
      expect(myResult.error).toBeUndefined();
      expect(myResult.isResult).toBe(true);
      expect(myResult.ok).toBe(true);
    });
  });

  describe("Result.error", () => {
    it("encapsulates a value that indicates a failure", () => {
      const myResult: Result<number, ErrorA> = Result.error(errorA);

      expect(myResult.value).toBeUndefined();
      expect(myResult.error).toEqual(errorA);
      expect(myResult.isResult).toBe(true);
      expect(myResult.ok).toBe(false);
    });
  });

  describe("Result.try", () => {
    it("sets the correct types", () => {
      const syncResult = Result.try(() => "some value");
      expectTypeOf(syncResult).toEqualTypeOf<Result<string, Error>>();

      const asyncResult = Result.try(async () => "some value");
      expectTypeOf(asyncResult).toEqualTypeOf<AsyncResult<string, Error>>();

      const syncResultFlattened = Result.try(
        () => Result.ok("some value") as Result<string, ErrorA>,
      );
      expectTypeOf(syncResultFlattened).toEqualTypeOf<Result<string, Error | ErrorA>>();

      const asyncResultFlattened = Result.try(
        async () => Result.ok("some value") as Result<string, ErrorA>,
      );
      expectTypeOf(asyncResultFlattened).toEqualTypeOf<AsyncResult<string, Error | ErrorA>>();

      const generatorResultA = Result.try(function* () {
        return "string literal";
      });
      expectTypeOf(generatorResultA).toEqualTypeOf<Result<string, Error>>();

      const generatorResultB = Result.try(function* () {
        return Result.ok("some value");
      });
      expectTypeOf(generatorResultB).toEqualTypeOf<Result<string, Error>>();

      const generatorResultC = Result.try(async function* () {
        return "string literal";
      });
      expectTypeOf(generatorResultC).toEqualTypeOf<AsyncResult<string, Error>>();

      const generatorResultD = Result.try(
        async function* () {
          return Result.ok("some value");
        },
        (error) => new ErrorA("my message", { cause: error }),
      );
      expectTypeOf(generatorResultD).toEqualTypeOf<AsyncResult<string, ErrorA>>();
    });

    it("executes a provided callback and wraps an successful outcome in a result", () => {
      const result = Result.try(() => "some value");
      assertOk(result);
      expect(result.value).toBe("some value");
    });

    it("executes a provided async-callback and wraps an successful outcome in a async-result", async () => {
      const asyncResult = Result.try(async () => "some value");

      expect(asyncResult).toBeInstanceOf(AsyncResult);

      const result = await asyncResult;

      assertOk(result);
      expectTypeOf(result.value).toBeString();
      expect(result.value).toBe("some value");
    });

    it("executes a provided callback and wraps a failed outcome in a result", () => {
      const result = Result.try(() => {
        throw new CustomError();

        // biome-ignore lint/correctness/noUnreachable: needed in order to infer the correct return type
        return "some value";
      });

      assertError(result);
      expect(result.error).toBeInstanceOf(CustomError);
    });

    it("lets you transform the error before it is returned as a result", () => {
      const result = Result.try(
        (): number => {
          throw new Error();
        },
        (error) => new ErrorA("my message", { cause: error }),
      );

      expectTypeOf(result).toEqualTypeOf<Result<number, ErrorA>>();
      expect(result.error).toBeInstanceOf(ErrorA);
    });

    it("lets you transform the error before it is returned as a result given an async function", async () => {
      const result = Result.try(
        async (): Promise<number> => {
          throw new Error();
        },
        (error) => new ErrorA("my message", { cause: error }),
      );

      expectTypeOf(result).toEqualTypeOf<AsyncResult<number, ErrorA>>();
      expect((await result).error).toBeInstanceOf(ErrorA);
    });

    it("executes a provided async-callback and wraps a failed outcome in a async-result", async () => {
      const asyncResult = Result.try(async () => {
        throw new CustomError();

        // biome-ignore lint/correctness/noUnreachable: needed in order to infer the correct return type
        return "some value";
      });

      expect(asyncResult).toBeInstanceOf(AsyncResult);

      const result = await asyncResult;
      assertError(result);
      expect(result.error).toBeInstanceOf(CustomError);
    });

    it("throws when exceptions are encountered in the transform function", async () => {
      await expect(() =>
        Result.try(
          async (): Promise<number> => {
            throw new CustomError();
          },
          (error) => {
            throw error;
          },
        ),
      ).rejects.toThrow(CustomError);
    });

    it("flattens another result-type when returned by the provided callback", () => {
      const resultA = Result.try(() => Result.ok("some value"));
      const resultB = Result.try(() => Result.error(new CustomError()));

      assertOk(resultA);
      expect(resultA.value).toBe("some value");

      assertError(resultB);
      expect(resultB.error).toBeInstanceOf(CustomError);
    });

    it("flattens another result-type when returned by the provided async-callback", async () => {
      const asyncResultA = Result.try(async () => Result.ok("some value"));
      const asyncResultB = Result.try(async () => Result.error(new CustomError()));

      expect(asyncResultA).toBeInstanceOf(AsyncResult);
      expect(asyncResultB).toBeInstanceOf(AsyncResult);

      const resultA = await asyncResultA;
      assertOk(resultA);
      expect(resultA.value).toBe("some value");

      const resultB = await asyncResultB;
      assertError(resultB);
      expect(resultB.error).toBeInstanceOf(CustomError);
    });

    it("executes a provided generator function and returns a result", () => {
      const result = Result.try(function* () {
        const a = yield* Result.ok(1);
        const b = yield* Result.ok(2);

        return a + b;
      });

      expectTypeOf(result).toEqualTypeOf<Result<number, Error>>();
      assertOk(result);
      expect(result.value).toBe(3);
    });

    it("executes a provided generator function and returns a failed result when an error is thrown", () => {
      const result = Result.try(function* () {
        const a = yield* Result.ok(12);
        throw new CustomError();

        // biome-ignore lint/correctness/noUnreachable: for testing purposes
        return a;
      });

      expectTypeOf(result).toEqualTypeOf<Result<number, Error>>();
      assertError(result);
      expect(result.error).toBeInstanceOf(CustomError);
    });

    it("executes a provided async generator function and returns a async-result", async () => {
      const asyncResult = Result.try(async function* () {
        const a = yield* Result.ok(1);
        const b = yield* asyncOk(2);

        return a + b;
      });

      expect(asyncResult).toBeInstanceOf(AsyncResult);
      expectTypeOf(asyncResult).toEqualTypeOf<AsyncResult<number, Error>>();

      const result = await asyncResult;
      assertOk(result);
      expect(result.value).toBe(3);
    });

    it("executes a provided async generator function and returns a failed async-result when an error is thrown", async () => {
      const asyncResult = Result.try(async function* () {
        const a = yield* Result.ok(12);
        throw new CustomError();

        // biome-ignore lint/correctness/noUnreachable: for testing purposes
        return a;
      });

      expectTypeOf(asyncResult).toEqualTypeOf<AsyncResult<number, Error>>();

      const result = await asyncResult;
      assertError(result);
      expect(result.error).toBeInstanceOf(CustomError);
    });
  });

  describe("Result.fromAsync", () => {
    it("transforms a promise holding a regular value into an async result", async () => {
      const asyncResult = Result.fromAsync(Promise.resolve(12));

      expectTypeOf(asyncResult).toEqualTypeOf<AsyncResult<number, never>>();
      expect(asyncResult).toBeInstanceOf(AsyncResult);
      const resolvedAsyncResult = await asyncResult;
      assertOk(resolvedAsyncResult);
      expect(resolvedAsyncResult.value).toBe(12);
    });

    it("transforms a promise holding a Result into an async result", async () => {
      const asyncResult = Result.fromAsync(Promise.resolve(Result.ok(12)));

      expectTypeOf(asyncResult).toEqualTypeOf<AsyncResult<number, never>>();
      expect(asyncResult).toBeInstanceOf(AsyncResult);
      const resolvedAsyncResult = await asyncResult;
      assertOk(resolvedAsyncResult);
      expect(resolvedAsyncResult.value).toBe(12);
    });

    it("transforms a promise holding a AsyncResult into an async result", async () => {
      const asyncResult = Result.fromAsync(Promise.resolve(asyncOk(12)));

      expectTypeOf(asyncResult).toEqualTypeOf<AsyncResult<number, never>>();
      expect(asyncResult).toBeInstanceOf(AsyncResult);
      const resolvedAsyncResult = await asyncResult;
      assertOk(resolvedAsyncResult);
      expect(resolvedAsyncResult.value).toBe(12);
    });

    it("does not track async exceptions but throws them instead", async () => {
      await expect(() =>
        Result.fromAsync(
          Promise.resolve().then(() => {
            throw new CustomError();
          }),
        ),
      ).rejects.toBeInstanceOf(CustomError);
    });

    it("throws when exceptions are encountered in the async function returning the promise", async () => {
      async function myFunction(): Promise<Result<number, ErrorB>> {
        throw new CustomError("Boom!");
      }

      await expect(() => Result.fromAsync(myFunction()).map(() => 12)).rejects.toThrow(CustomError);
    });

    it("takes an async function and turns it into an async-result", async () => {
      const result = Result.fromAsync(async () => {
        await sleep();
        return Result.ok(12);
      });

      expect(result).toBeInstanceOf(AsyncResult);
      expectTypeOf(result).toEqualTypeOf<AsyncResult<number, never>>();
      expect(await result).toEqual(Result.ok(12));
    });

    it("takes an async function that possibly returns multiple types", async () => {
      const exec = (value: number) =>
        Result.fromAsync(async () => {
          if (value === 1) {
            return "one" as const;
          }

          if (value === 2) {
            return Result.ok("two" as const);
          }

          if (value === 3) {
            return asyncOk("three" as const);
          }

          if (value === 4) {
            return Promise.resolve("four" as const);
          }

          if (value === 5) {
            return Result.error(new ErrorA("five"));
          }

          return Promise.resolve(Result.error(new ErrorB()));
        });

      expectTypeOf(exec).returns.toEqualTypeOf<
        AsyncResult<"one" | "two" | "three" | "four", ErrorA | ErrorB>
      >();

      expect(await exec(1)).toEqual(Result.ok("one"));
      expect(await exec(2)).toEqual(Result.ok("two"));
      expect(await exec(3)).toEqual(Result.ok("three"));
      expect(await exec(4)).toEqual(Result.ok("four"));
      expect(await exec(5)).toEqual(Result.error(new ErrorA("five")));
      expect(await exec(6)).toEqual(Result.error(new ErrorB()));
    });
  });

  describe("Result.gen", () => {
    it("handles a sync generator function correctly", () => {
      const result = Result.gen(function* () {
        const a = yield* Result.ok(1) as Result<number, ErrorA>;
        const b = yield* Result.ok(2) as Result<number, ErrorB>;

        return a + b;
      });

      expectTypeOf(result).toEqualTypeOf<Result<number, ErrorA | ErrorB>>();
      expect(result).toEqual(Result.ok(3));
    });

    it("handles a sync generator function that yields an error correctly", () => {
      const result = Result.gen(function* () {
        const a = yield* Result.error(new ErrorA()) as Result<number, ErrorA>;

        throw new Error("This should not be reached");

        // biome-ignore lint/correctness/noUnreachable: for testing
        const b = yield* Result.ok(2) as Result<number, ErrorB>;

        return a + b;
      });

      expectTypeOf(result).toEqualTypeOf<Result<number, ErrorA | ErrorB>>();
      expect(result).toEqual(Result.error(new ErrorA()));
    });

    it("handles an async generator function correctly", async () => {
      const asyncResult = Result.gen(function* () {
        const a = yield* Result.ok(1) as Result<number, ErrorA>;
        const b = yield* asyncOk(2) as AsyncResult<number, ErrorB>;
        const c = yield* Result.ok(3) as Result<number, ErrorB>;

        return a + b + c;
      });

      expectTypeOf(asyncResult).toEqualTypeOf<AsyncResult<number, ErrorA | ErrorB>>();
      expect(asyncResult).toBeInstanceOf(AsyncResult);
      const result = await asyncResult;
      expect(result).toEqual(Result.ok(6));
    }, 1000);

    it("handles an async generator function that yields an error correctly", async () => {
      const asyncResult = Result.gen(function* () {
        const a = yield* Result.ok(1) as Result<number, ErrorA>;
        const b = yield* Result.fromAsync(
          Promise.resolve(Result.error(new ErrorB())),
        ) as AsyncResult<number, ErrorB>;

        throw new Error("This should not be reached");

        // biome-ignore lint/correctness/noUnreachable: for testing
        const c = yield* Result.ok(3) as Result<number, ErrorB>;

        return a + b + c;
      });

      expectTypeOf(asyncResult).toEqualTypeOf<AsyncResult<number, ErrorA | ErrorB>>();
      expect(asyncResult).toBeInstanceOf(AsyncResult);
      const result = await asyncResult;
      expect(result).toEqual(Result.error(new ErrorB()));
    }, 1000);

    it("supports nested sync generator functions", () => {
      function* syncFn() {
        const a = yield* Result.ok(1) as Result<number, ErrorA>;
        const b = yield* Result.ok(2) as Result<number, ErrorB>;
        return a + b;
      }

      const nestedSync = Result.gen(function* () {
        const a = yield* Result.ok(1) as Result<number, ErrorA>;
        const b = yield* syncFn();

        return a + b;
      });

      expectTypeOf(nestedSync).toEqualTypeOf<Result<number, ErrorA | ErrorB>>();
      expect(nestedSync).toEqual(Result.ok(4));
    });

    it("supports nested async generator functions", async () => {
      async function* asyncFn() {
        const a = yield* Result.ok(1) as Result<number, ErrorA>;
        const b = yield* asyncOk(2) as AsyncResult<number, ErrorB>;

        return a + b;
      }

      const nestedAsync = Result.gen(async function* () {
        const a = yield* Result.ok(1) as Result<number, ErrorA>;
        const b = yield* asyncFn();

        return a + b;
      });

      expectTypeOf(nestedAsync).toEqualTypeOf<AsyncResult<number, ErrorA | ErrorB>>();

      expect(nestedAsync).toBeInstanceOf(AsyncResult);
      const result = await nestedAsync;
      expect(result).toEqual(Result.ok(4));
    });

    it("supports generator functions that return a literal value", async () => {
      const asyncResult = Result.gen(async function* () {
        return 12;
      });

      expectTypeOf(asyncResult).toEqualTypeOf<AsyncResult<number, never>>();
      expect(asyncResult).toBeInstanceOf(AsyncResult);
      expect(await asyncResult).toEqual(Result.ok(12));
    });

    it("supports sync generator functions that return a result", () => {
      const asyncResult = Result.gen(function* () {
        return Result.ok(12);
      });

      expectTypeOf(asyncResult).toEqualTypeOf<Result<number, never>>();
      expect(asyncResult).toBeInstanceOf(Result);
      expect(asyncResult).toEqual(Result.ok(12));
    });

    it("supports async generator functions that returns a result", async () => {
      const asyncResult = Result.gen(async function* () {
        return Result.ok(12) as Result<number, ErrorA>;
      });

      expectTypeOf(asyncResult).toEqualTypeOf<AsyncResult<number, ErrorA>>();
      expect(asyncResult).toBeInstanceOf(AsyncResult);
      expect(await asyncResult).toEqual(Result.ok(12));
    });

    it("correctly detects when an async result is returned", () => {
      const result = Result.gen(function* () {
        return asyncOk(12) as AsyncResult<number, ErrorA>;
      });

      expectTypeOf(result).toEqualTypeOf<AsyncResult<number, ErrorA>>();
    });

    it("does not track thrown expections", () => {
      expect(() =>
        Result.gen(function* () {
          throw new CustomError("Boom!");
        }),
      ).to.throw(CustomError);
    });

    it("does not track thrown expections in async generator functions", async () => {
      await expect(() =>
        Result.gen(async function* () {
          throw new CustomError("Boom!");
        }),
      ).rejects.toThrow(CustomError);
    });

    it("mixed", async () => {
      function* someOtherFunc() {
        yield 5; // this should be simply ignored
        return 4;
      }

      function* someFunc() {
        const a = yield* someOtherFunc();
        return a;
      }

      const asyncResult = Result.gen(function* () {
        const a = yield* Result.ok(1) as Result<number, ErrorA>;
        const b = yield* asyncOk(2) as AsyncResult<number, ErrorB>;
        const c = yield* Result.ok(3) as Result<number, ErrorB>;
        const d = yield* someFunc();

        return a + b + c + d;
      });

      const result = await asyncResult;
      expect(result).toEqual(Result.ok(10));
    });

    it("allows to to pass the 'this' context", () => {
      class MyClass {
        constructor(public someValue: number) {}

        methodA() {
          return Result.gen(this, function* () {
            return this.someValue;
          });
        }
      }

      const result = new MyClass(42).methodA();
      expectTypeOf(result).toEqualTypeOf<Result<number, never>>();
      assertOk(result);
      expect(result.value).toBe(42);
    });

    it("allows you to pass a generator directly", () => {
      function* generatorFunction(value: number) {
        const a = yield* Result.ok(1) as Result<number, ErrorA>;

        return a + value;
      }

      const result = Result.gen(generatorFunction(2));

      expectTypeOf(result).toEqualTypeOf<Result<number, ErrorA>>();
      assertOk(result);
      expect(result.value).toBe(3);
    });

    it("allows you to pass a generator directly that throws", () => {
      function* generatorFunction(value: number) {
        const a = yield* Result.ok(1) as Result<number, ErrorA>;

        throw new Error("boom");

        // biome-ignore lint/correctness/noUnreachable: for testing
        return a + value;
      }

      expect(() => Result.gen(generatorFunction(2))).toThrow(new Error("boom"));
    });
  });

  describe("instance methods and getters", () => {
    describe("$inferValue / $inferError", () => {
      it("infers the value and error type of a result", () => {
        const result = Result.ok(42) as Result<number, ErrorA>;

        expectTypeOf(result.$inferValue).toEqualTypeOf<number>();
        expectTypeOf(result.$inferError).toEqualTypeOf<ErrorA>();
      });
    });

    describe("value", () => {
      it("returns the encapsulated value on success", () => {
        const result = Result.ok(42) as Result<number, ErrorA>;
        expectTypeOf(result.value).toEqualTypeOf<number | undefined>();
        expect(result.value).toBe(42);
      });

      it("is aware whether there is a possible error or not", () => {
        const result = Result.ok(42);
        expectTypeOf(result).toEqualTypeOf<Result.Ok<number>>();
        // since the error type is 'never', in this case, the value can only be a number
        expectTypeOf(result.value).toEqualTypeOf<number>();
      });

      it("is aware whether there is a possible value or not", () => {
        const result = Result.error(errorA);
        expectTypeOf(result).toEqualTypeOf<Result.Error<ErrorA>>();
        // since the value type is 'never', in this case, the value can only be undefined
        expectTypeOf(result.value).toEqualTypeOf<undefined>();
      });

      it("also works when the result is a union of multiple results", () => {
        const result = Result.ok(42) as Result<never, ErrorA> | Result<number, never>;

        expectTypeOf(result.value).toEqualTypeOf<number | undefined>();
      });
    });

    describe("error", () => {
      it("returns the encapsulated error on failure", () => {
        const result = Result.error(errorA) as Result<number, ErrorA>;
        expectTypeOf(result.error).toEqualTypeOf<ErrorA | undefined>();
        expect(result.error).toEqual(errorA);
      });

      it("is aware whether there is a possible value or not", () => {
        const result = Result.error(errorA);
        expectTypeOf(result).toEqualTypeOf<Result.Error<ErrorA>>();
        // since the value type is 'never', in this case, the error can only be of type 'ErrorA'
        expectTypeOf(result.error).toEqualTypeOf<ErrorA>();
      });

      it("is aware whether there is a possible error or not", () => {
        const result = Result.ok(42);
        expectTypeOf(result).toEqualTypeOf<Result.Ok<number>>();
        // since the error type is 'never', in this case, the error can only be undefined
        expectTypeOf(result.error).toEqualTypeOf<undefined>();
      });

      it("also works when the result is a union of multiple results", () => {
        const result = Result.ok(42) as Result<never, ErrorA> | Result<number, never>;

        expectTypeOf(result.error).toEqualTypeOf<ErrorA | undefined>();
      });
    });

    it("narrows destructured outcomes by ok", async () => {
      const check = (result: Result<number, ErrorA>) => {
        const { ok, value, error } = result;
        if (ok) {
          expectTypeOf(value).toEqualTypeOf<number>();
          expect(error).toBeUndefined();
          return value;
        }
        expectTypeOf(error).toEqualTypeOf<ErrorA>();
        expect(value).toBeUndefined();
        return error;
      };

      expect(check(Result.ok(2))).toBe(2);
      expect(check(Result.error(errorA))).toBe(errorA);
      expect(check(await asyncOk(2))).toBe(2);
      expect(check(await asyncError(errorA))).toBe(errorA);
    });

    describe("errorOrNull", () => {
      it("returns the error on failure", () => {
        const result = Result.error(new CustomError()) as Result<number, CustomError>;

        expectTypeOf(result.errorOrNull()).toEqualTypeOf<CustomError | null>();

        expect(result.errorOrNull()).toBeInstanceOf(CustomError);
      });

      it("returns null on success", () => {
        const result = Result.ok(2) as Result<number, CustomError>;

        // Note: TS is smart enough to know that in this case there will never be an error
        // because of the Result<number, never> type.
        expectTypeOf(result.errorOrNull()).toEqualTypeOf<CustomError | null>();

        expect(result.errorOrNull()).toBe(null);
      });

      it("is aware whether there is a possible value or not", () => {
        const failureResult = Result.error(new CustomError());
        expectTypeOf(failureResult).toEqualTypeOf<Result.Error<CustomError>>();
        // since the value type is 'never', in this case, the error can only be of type 'CustomError'
        expectTypeOf(failureResult.errorOrNull()).toEqualTypeOf<CustomError>();

        const okResult = Result.ok(42);
        expectTypeOf(okResult).toEqualTypeOf<Result.Ok<number>>();
        // since the error type is 'never', in this case, the error can only be null
        expectTypeOf(okResult.errorOrNull()).toEqualTypeOf<null>();
      });
    });

    describe("getOrNull", () => {
      it("returns null on failure", () => {
        const result = Result.error(new CustomError()) as Result<number, CustomError>;

        expectTypeOf(result.getOrNull()).toEqualTypeOf<number | null>();

        expect(result.getOrNull()).toBe(null);
      });

      it("returns the encapsulated value on success", () => {
        const result = Result.ok(2) as Result<number, CustomError>;

        expectTypeOf(result.getOrNull()).toEqualTypeOf<number | null>();

        expect(result.getOrNull()).toBe(2);
      });

      it("is aware whether there is a possible error or not", () => {
        const okResult = Result.ok(42);
        expectTypeOf(okResult).toEqualTypeOf<Result.Ok<number>>();
        // since the error type is 'never', in this case, the error can only be a number
        expectTypeOf(okResult.getOrNull()).toEqualTypeOf<number>();

        const failureResult = Result.error(new CustomError());
        expectTypeOf(failureResult).toEqualTypeOf<Result.Error<CustomError>>();
        // since the value type is 'never', in this case, the value can only be a number
        expectTypeOf(failureResult.getOrNull()).toEqualTypeOf<null>();
      });
    });

    describe("toString", () => {
      it("returns a string friendly version of an encapsulated error with a message", () => {
        const result = Result.error(new CustomError("Cannot find item"));

        expect(result.toString()).toBe("Result.error(Error: Cannot find item)");
      });

      it("returns a string friendly version of an encapsulated primitive value", () => {
        const result = Result.ok(1);

        expect(result.toString()).toBe("Result.ok(1)");
      });
      it("returns a string friendly version of an encapsulated object value", () => {
        const result = Result.ok({ a: 12 });

        expect(result.toString()).toBe("Result.ok([object Object])");
      });
    });

    describe("getOrDefault", () => {
      it("returns the encapsulated value when the result is ok", () => {
        const result = Result.ok(2);

        const outcome = result.getOrDefault(4);

        expectTypeOf(outcome).toEqualTypeOf<number>();
        expect(outcome).toBe(2);
      });

      it("returns the provided default value when the result represents a failure", () => {
        const result = Result.error(new CustomError()) as Result<number, CustomError>;

        const outcome = result.getOrDefault(4);

        expectTypeOf(outcome).toEqualTypeOf<number>();
        expect(outcome).toBe(4);
      });
    });

    describe("getOrElse", () => {
      it("returns the encapsulated value when the result is ok", () => {
        const result = Result.ok(2);

        const elseFn = vi.fn().mockReturnValue(4) as () => number;

        expect(result.getOrElse(elseFn)).toBe(2);
        expect(elseFn).not.toHaveBeenCalled();
      });

      it("returns the result of the handler function for the encapsulated error type if it is a failure", () => {
        const result = Result.error(new CustomError()) as Result<number, CustomError>;

        const outcome = result.getOrElse((error) => {
          expectTypeOf(error).toEqualTypeOf<CustomError>();
          return 4;
        });

        expect(outcome).toBe(4);
      });

      it("returns a promise when the handler function is async", async () => {
        const result = Result.error(new CustomError()) as Result<number, CustomError>;

        const outcome = result.getOrElse(async () => {
          return 4;
        });

        expect(outcome).toBeInstanceOf(Promise);
        expect(await outcome).toBe(4);
      });

      it("returns a promise when the handler function is async even though the result is ok", async () => {
        const result = Result.ok(12) as Result<number, CustomError>;

        const outcome = result.getOrElse(async () => {
          return 4;
        });

        expect(outcome).toBeInstanceOf(Promise);
        expect(await outcome).toBe(12);
      });
    });

    describe("getOrThrow", () => {
      it("returns the encapsulated value when the result is ok", () => {
        const result = Result.ok(2);

        expectTypeOf(result.getOrThrow()).toEqualTypeOf<number>();
        expect(result.getOrThrow()).toBe(2);
      });

      it("throws the encapsulated error when the result represents a failure", () => {
        const result = Result.error(new CustomError());

        expect(() => result.getOrThrow()).toThrow(CustomError);
      });
    });

    describe("tapError", () => {
      it("replaces the failure with the failure of a returned result and keeps it otherwise", () => {
        class AlertError extends Error {}
        const base = Result.error(new CustomError()) as Result<number, CustomError>;
        const replaced = base.tapError(() => Result.error(new AlertError()));
        expectTypeOf(replaced).toEqualTypeOf<Result<number, CustomError | AlertError>>();
        assertError(replaced);
        expect(replaced.error).toBeInstanceOf(AlertError);

        const kept = base.tapError(() => Result.ok("ignored"));
        assertError(kept);
        expect(kept.error).toBeInstanceOf(CustomError);
      });

      it("skips the action on success", () => {
        const spy = vi.fn();
        const ok = Result.ok(1).tapError(spy);
        expectTypeOf(ok).toEqualTypeOf<Result<number, never>>();
        assertOk(ok);
        expect(spy).not.toHaveBeenCalled();
      });

      it("allows you to execute a side-effect when dealing with a failure", () => {
        const result = Result.error(errorA);

        const spy = vi.fn();

        const outcome = result.tapError((error) => {
          expectTypeOf(error).toEqualTypeOf<ErrorA>();
          spy();
        });

        expect(outcome).toBe(result);
        expect(spy).toHaveBeenCalled();
      });

      it("does not call the provided callback when dealing with a successful result", () => {
        const result = Result.ok(1);

        const callback = vi.fn();
        result.tapError(callback);

        expect(callback).not.toHaveBeenCalled();
      });

      it("accepts an async callback as well", async () => {
        const result = Result.error(errorA) as Result<number, ErrorA>;

        const outcome = result.tapError(async (error) => {
          expectTypeOf(error).toEqualTypeOf<ErrorA>();
        });

        expectTypeOf(outcome).toEqualTypeOf<Result.Ok<number> | AsyncResult<number, ErrorA>>();
        expect(outcome).toBeInstanceOf(AsyncResult);

        const resolvedOutcome = await outcome;
        assertError(resolvedOutcome);
      });

      it("returns an async result when an async callback passed even though the result is ok", async () => {
        const result = Result.ok(12) as Result<number, ErrorA>;

        const outcome = result.tapError(async (error) => {
          expectTypeOf(error).toEqualTypeOf<ErrorA>();
        });

        expectTypeOf(outcome).toEqualTypeOf<Result.Ok<number> | AsyncResult<number, ErrorA>>();
        expect(outcome).toBeInstanceOf(AsyncResult);

        const resolvedOutcome = await outcome;
        assertOk(resolvedOutcome);
        expect(result.value).toBe(12);
      });
    });

    describe("tap", () => {
      it("fails the chain with the failure of a returned result and keeps the value otherwise", () => {
        class AuditError extends Error {}
        const audited = Result.ok(12).tap(() => Result.error(new AuditError()));
        expectTypeOf(audited).toEqualTypeOf<Result<number, AuditError>>();
        assertError(audited);
        expect(audited.error).toBeInstanceOf(AuditError);

        const kept = Result.ok(12).tap(() => Result.ok("ignored"));
        expectTypeOf(kept).toEqualTypeOf<Result<number, never>>();
        assertOk(kept);
        expect(kept.value).toBe(12);
      });

      it("awaits a returned async result and fails the chain with its failure", async () => {
        class AuditError extends Error {}
        const audited = Result.ok(12).tap(() => asyncError(new AuditError()));
        expect(audited).toBeInstanceOf(AsyncResult);
        const settled = await audited;
        assertError(settled);
        expect(settled.error).toBeInstanceOf(AuditError);
      });

      it("allows you to execute a side-effect when dealing with a successful result", () => {
        const result = Result.ok(12);

        const spy = vi.fn();

        const outcome = result.tap((value) => {
          expectTypeOf(value).toEqualTypeOf<number>();
          spy();
        });

        expect(outcome).toBe(result);
        expect(spy).toHaveBeenCalled();
      });

      it("does not call the on-success handler when the result represents a failure", () => {
        const result = Result.error(new CustomError());

        const handler = vi.fn();
        result.tap(handler);

        expect(handler).not.toHaveBeenCalled();
      });

      it("accepts an async callback as well", async () => {
        const result = Result.ok(12);

        const outcome = result.tap(async (value) => {
          expectTypeOf(value).toEqualTypeOf<number>();
        });

        expectTypeOf(outcome).toEqualTypeOf<AsyncResult<number, never>>();
        expect(outcome).toBeInstanceOf(AsyncResult);

        const resolvedOutcome = await outcome;
        assertOk(resolvedOutcome);
      });

      it("returns an async result when an async callback passed even though the result is a failure", async () => {
        const result = Result.error(new CustomError()) as Result<number, CustomError>;

        const outcome = result.tap(async (value) => {
          expectTypeOf(value).toEqualTypeOf<number>();
        });

        expectTypeOf(outcome).toEqualTypeOf<
          Result.Error<CustomError> | AsyncResult<number, CustomError>
        >();
        expect(outcome).toBeInstanceOf(AsyncResult);

        const resolvedOutcome = await outcome;
        assertError(resolvedOutcome);
      });
    });

    describe("map", () => {
      it("maps an encapsulated successful value to a next result using a transform function", () => {
        const result = Result.ok(2);
        const nextResult = result.map((value) => value * 2);
        expectTypeOf(nextResult).toEqualTypeOf<Result<number, never>>();
        assertOk(nextResult);
        expect(nextResult.value).toBe(4);
        expect(result).not.toBe(nextResult);
      });

      it("maps an encapsulated successful value to an async-result using an async transform function", async () => {
        const result = Result.ok(2);
        const nextAsyncResult = result.map(async (value) => value * 2);
        expectTypeOf(nextAsyncResult).toEqualTypeOf<AsyncResult<number, never>>();
        expect(nextAsyncResult).toBeInstanceOf(AsyncResult);

        const nextResult = await nextAsyncResult;

        assertOk(nextResult);
        expect(nextResult.value).toBe(4);
      });

      it("lets you map over an encapsulated failed value by simply ignoring the transform function and returning the failed result", () => {
        const result = Result.error(new CustomError()) as Result<number, CustomError>;
        const nextResult = result.map((value) => value * 2);

        expectTypeOf(nextResult).toEqualTypeOf<Result<number, CustomError>>();
        expect(result).toBe(nextResult);
        assertError(nextResult);
        expect(nextResult.error).toBeInstanceOf(CustomError);
      });

      it("accounts for the async transform function even when it is a failed result", async () => {
        const result = Result.error(new CustomError()) as Result<number, CustomError>;
        const nextAsyncResult = result.map(async (value) => value * 2);

        expectTypeOf(nextAsyncResult).toEqualTypeOf<
          Result.Error<CustomError> | AsyncResult<number, CustomError>
        >();
        expect(nextAsyncResult).toBeInstanceOf(AsyncResult);

        const nextResult = await nextAsyncResult;
        assertError(nextResult);
        expect(nextResult.error).toBeInstanceOf(CustomError);
      });

      it("flattens a returning result from the transformation", () => {
        const result = Result.ok(2);
        const nextResult = result.map((value) => Result.ok(value * 2));
        expectTypeOf(nextResult).toEqualTypeOf<Result<number, never>>();
        assertOk(nextResult);
        expect(nextResult.value).toBe(4);
        expect(result).not.toBe(nextResult);
      });

      it("flattens a returning result from the async transformation", async () => {
        const result = Result.ok(2);
        const nextAsyncResult = result.map(async (value) => Result.ok(value * 2));
        expectTypeOf(nextAsyncResult).toEqualTypeOf<AsyncResult<number, never>>();

        const nextResult = await nextAsyncResult;

        assertOk(nextResult);
        expect(nextResult.value).toBe(4);
        expect(result).not.toBe(nextResult);
      });

      it("flattens a returning async-result from the transformation", async () => {
        const result = Result.ok(2);
        const otherAsyncResult = Result.fromAsync(Promise.resolve("some value"));

        const nextAsyncResult = result.map(() => otherAsyncResult);
        expectTypeOf(nextAsyncResult).toEqualTypeOf<AsyncResult<string, never>>();

        const nextResult = await nextAsyncResult;

        assertOk(nextResult);
        expect(nextResult.value).toBe("some value");
        expect(result).not.toBe(nextResult);
      });

      it("does not track errors thrown inside the transformation function", () => {
        expect(() =>
          Result.ok(2).map((): number => {
            throw new CustomError();
          }),
        ).to.throw(CustomError);
      });

      it("will convert a failure into an async-result when an async transform function was given", async () => {
        const result = Result.error(new CustomError()) as Result<number, CustomError>;

        const asyncResult = result.map(async (x) => x * 2);

        expectTypeOf(asyncResult).toEqualTypeOf<
          Result.Error<CustomError> | AsyncResult<number, CustomError>
        >();

        expect(asyncResult).toBeInstanceOf(AsyncResult);

        const resolvedAsyncResult = await asyncResult;
        assertError(resolvedAsyncResult);
        expect(resolvedAsyncResult.error).toBeInstanceOf(CustomError);
      });

      it("merges a union of complex results into a single result", () => {
        const result = Result.ok(2) as Result<number, ErrorA> | Result<never, ErrorB>;

        const nextResult = result.map((value) =>
          value === 2 ? Result.ok(value * 2) : Result.error(new CustomError()),
        );

        expectTypeOf(nextResult).toEqualTypeOf<Result<number, CustomError | ErrorA | ErrorB>>();

        expectTypeOf(nextResult).not.toEqualTypeOf<
          | Result<number, ErrorA>
          | Result<never, CustomError | ErrorA>
          | Result<number, ErrorB>
          | Result<never, CustomError | ErrorB>
        >();
      });

      it("resolves the correct type when the returned value is a union of result and async-result", async () => {
        const result = Result.ok(2) as Result<number, ErrorA>;

        const nextResult = (
          await result.map((value) =>
            value > 2
              ? Result.error(new ErrorB())
              : Result.fromAsync(Promise.resolve("some value")),
          )
        ).map((value) => {
          expectTypeOf(value).toEqualTypeOf<string>();

          return value.toUpperCase();
        });

        expectTypeOf(nextResult).toEqualTypeOf<Result<string, ErrorA | ErrorB>>();

        const outcome = await nextResult;
        assertOk(outcome);
        expect(outcome.value).toBe("SOME VALUE");
      });

      it("resolves the correct type when the returned value is a union of result-like and regular values", async () => {
        function runSync(value: number) {
          return Result.ok(value).map((value) => {
            if (value === 1) {
              return "one";
            }

            if (value === 2) {
              return Result.ok("two" as const);
            }

            return Result.error(new ErrorB());
          });
        }

        expectTypeOf(runSync(1)).toEqualTypeOf<Result<"one" | "two", ErrorB>>();
        expect(runSync(1)).toEqual(Result.ok("one"));
        expect(runSync(2)).toEqual(Result.ok("two"));
        expect(runSync(3)).toEqual(Result.error(new ErrorB()));

        function runAsync(value: number) {
          return Result.ok(value).map(async (value) => {
            if (value === 1) {
              return "one";
            }

            if (value === 2) {
              return Result.ok("two" as const);
            }

            return Result.error(new ErrorB());
          });
        }

        expectTypeOf(runAsync(1)).toEqualTypeOf<AsyncResult<"one" | "two", ErrorB>>();
        expect(await runAsync(1)).toEqual(Result.ok("one"));
        expect(await runAsync(2)).toEqual(Result.ok("two"));
        expect(await runAsync(3)).toEqual(Result.error(new ErrorB()));
      });

      it("takes an sync generator function as a transform function", () => {
        const result = Result.ok(1) as Result<number, ErrorA>;
        const nextResult = result.map(function* (value) {
          expectTypeOf(value).toEqualTypeOf<number>();

          const other = yield* Result.ok(2) as Result<number, ErrorB>;

          return value + other;
        });

        expectTypeOf(nextResult).toEqualTypeOf<Result<number, ErrorA | ErrorB>>();
        assertOk(nextResult);
        expect(nextResult.value).toBe(3);
      });

      it("takes an async generator function as a transform function", async () => {
        const result = Result.ok(1) as Result<number, ErrorA>;
        const nextAsyncResult = result.map(async function* (value) {
          expectTypeOf(value).toEqualTypeOf<number>();

          const other = yield* asyncOk(2) as AsyncResult<number, ErrorB>;

          return value + other;
        });

        expectTypeOf(nextAsyncResult).toEqualTypeOf<
          Result.Error<ErrorA> | AsyncResult<number, ErrorA | ErrorB>
        >();
        expect(nextAsyncResult).toBeInstanceOf(AsyncResult);

        const nextResult = await nextAsyncResult;
        assertOk(nextResult);
        expect(nextResult.value).toBe(3);
      });
    });

    describe("mapError", () => {
      it("lets you transform the error of a failed result into a new error", () => {
        const result = Result.error(new ErrorA()) as Result<number, ErrorA>;

        const nextResult = result.mapError((error) => {
          expectTypeOf(error).toEqualTypeOf<ErrorA>();
          return new ErrorB();
        });

        expectTypeOf(nextResult).toEqualTypeOf<Result<number, ErrorB>>();

        assertError(nextResult);

        expect(nextResult.error).toBeInstanceOf(ErrorB);
      });

      it("throws when an exception is thrown while transforming the error", () => {
        const fn = () =>
          Result.error(new ErrorA()).mapError(() => {
            throw new Error("boom");
          });

        expect(fn).to.throw(/boom/);
      });

      it("ignores the operation when the result is ok", () => {
        const result = Result.ok(2);

        const spy = vi.fn();
        const nextResult = result.mapError(spy);

        assertOk(nextResult);
        expect(spy).not.toHaveBeenCalled();
      });
    });

    describe("recover", () => {
      it("allows you to transform a result which represents a failure into a result that represents a success", () => {
        const result = Result.error(new CustomError());

        const recoveredResult = result.recover((error) => {
          expectTypeOf(error).toEqualTypeOf<CustomError>();
          return 10;
        });

        expectTypeOf(recoveredResult).toEqualTypeOf<Result<number, never>>();

        assertOk(recoveredResult);
        expect(recoveredResult).not.toBe(result);
        expect(recoveredResult.value).toBe(10);
      });

      it("does not catch exceptions when the transform function throws an exception", () => {
        const result = Result.error(new CustomError());

        const ERROR = "error";

        expect(() =>
          result.recover((_error) => {
            throw ERROR;
          }),
        ).to.throw(ERROR);
      });

      it("gets simply ignored when the result is ok", () => {
        const result = Result.ok(12) as Result<number, CustomError>;

        const transform = vi.fn();
        result.recover(transform);

        expect(transform).not.toHaveBeenCalled();
      });

      it("will convert a success into an async-result when an async transform function was given", async () => {
        const result = Result.ok(12) as Result<number, CustomError>;

        const asyncResult = result.recover(async () => 24);

        expectTypeOf(asyncResult).toEqualTypeOf<Result.Ok<number> | AsyncResult<number, never>>();
        expect(asyncResult).toBeInstanceOf(AsyncResult);

        const resolvedAsyncResult = await asyncResult;

        // after recovery the result can only be a success, and TS knows this,
        // so we don't have to perform any assertions here
        expectTypeOf(resolvedAsyncResult.value).toEqualTypeOf<number>();

        assertOk(resolvedAsyncResult);
        expect(resolvedAsyncResult.value).toBe(12);
      });

      it("flattens to a result when the transform function returns another result", () => {
        const result = Result.error(new CustomError());

        const recoveredResultA = result.recover(() => Result.ok(12) as Result<number, ErrorA>);
        expectTypeOf(recoveredResultA).toEqualTypeOf<Result<number, ErrorA>>();
        assertOk(recoveredResultA);
        expect(recoveredResultA.value).toBe(12);

        const recoveredResultB = result.recover(
          () => Result.error(errorA) as Result<number, ErrorA>,
        );
        expectTypeOf(recoveredResultB).toEqualTypeOf<Result<number, ErrorA>>();
        assertError(recoveredResultB);
        expect(recoveredResultB.error).toEqual(errorA);
      });

      it("handles async transform functions", async () => {
        const result = Result.error(new CustomError());

        const asyncResult = result.recover(async () => Result.ok(12));
        expect(asyncResult).toBeInstanceOf(AsyncResult);
        const recoveredResult = await asyncResult;
        assertOk(recoveredResult);
        expect(recoveredResult.value).toBe(12);
      });

      it("supports a generator function as transform callback", async () => {
        const result = Result.error(new CustomError());

        const recoveredResult = result.recover(function* () {
          return yield* Result.ok(12);
        });
        expect(recoveredResult).toBeInstanceOf(Result);
        assertOk(recoveredResult);
        expect(recoveredResult.value).toBe(12);
      });

      it("supports an async generator function as transform callback", async () => {
        const result = Result.error(new CustomError());

        const recoveredResult = result.recover(async function* () {
          return yield* Result.ok(12);
        });
        expect(recoveredResult).toBeInstanceOf(AsyncResult);
        const resolvedRecoveredResult = await recoveredResult;
        assertOk(resolvedRecoveredResult);
        expect(resolvedRecoveredResult.value).toBe(12);
      });
    });
  });

  describe("Misc type checks", () => {
    it("unions between multiple result types", () => {
      const result = Result.ok(12) as
        | Result<never, ErrorA>
        | Result<never, ErrorB>
        | Result<number, never>;

      expectTypeOf(result.error).toEqualTypeOf<ErrorA | ErrorB | undefined>();
      expectTypeOf(result.value).toEqualTypeOf<number | undefined>();

      if (result.ok) {
        expectTypeOf(result.value).toEqualTypeOf<number>();
      }
      if (!result.ok) {
        expectTypeOf(result.error).toEqualTypeOf<ErrorA | ErrorB>();
      }

      expectTypeOf(result.errorOrNull()).toEqualTypeOf<ErrorA | ErrorB | null>();

      expectTypeOf(result.getOrNull()).toEqualTypeOf<number | null>();

      expectTypeOf(result.getOrDefault("aaa")).toEqualTypeOf<number | string>();

      expectTypeOf(
        result.getOrElse((error) => {
          expectTypeOf(error).toEqualTypeOf<ErrorA | ErrorB>();
          return 2;
        }),
      ).toEqualTypeOf<number>();

      expectTypeOf(result.getOrThrow()).toEqualTypeOf<number>();

      expectTypeOf(
        result.match({
          Ok: (value) => {
            expectTypeOf(value).toEqualTypeOf<number>();
            return 1;
          },
          Unknown: (error) => {
            expectTypeOf(error.cause).toEqualTypeOf<ErrorA | ErrorB>();
            return 2;
          },
        }),
      ).toEqualTypeOf<number>();

      expectTypeOf(
        result.tapError((error) => {
          expectTypeOf(error).toEqualTypeOf<ErrorA | ErrorB>();
          return 2;
        }),
      ).toMatchTypeOf<Result<number, ErrorA | ErrorB>>();

      expectTypeOf(
        result.tap((value) => {
          expectTypeOf(value).toEqualTypeOf<number>();
          return 2;
        }),
      ).toMatchTypeOf<Result<number, ErrorA | ErrorB>>();

      expectTypeOf(result.map((value) => value * 2)).toMatchTypeOf<
        Result<number, ErrorA | ErrorB>
      >();

      expectTypeOf(
        result.recover((error) => {
          expectTypeOf(error).toEqualTypeOf<ErrorA | ErrorB>();
          return 2;
        }),
      ).toEqualTypeOf<Result<number, never>>();
    });
  });

  it("correctly narrows the type of the result when using ok", () => {
    const resultA = Result.ok(12) as Result<number, ErrorA>;
    const resultB = Result.ok(12) as Result<number, ErrorB>;

    if (resultA.ok) {
      expectTypeOf(resultA).toEqualTypeOf<Result.Ok<number>>;
      expectTypeOf(resultA.value).toBeNumber();
      expectTypeOf(resultA.error).toBeUndefined();
    } else {
      expectTypeOf(resultA).toEqualTypeOf<Result.Error<ErrorA>>();
      expectTypeOf(resultA.value).toBeUndefined();
      expectTypeOf(resultA.error).toEqualTypeOf<ErrorA>();
    }

    if (!resultB.ok) {
      expectTypeOf(resultB).toEqualTypeOf<Result.Error<ErrorB>>();
      expectTypeOf(resultB.value).toBeUndefined();
      expectTypeOf(resultB.error).toEqualTypeOf<ErrorB>();
      return;
    }

    expectTypeOf(resultB).toEqualTypeOf<Result.Ok<number>>();
    expectTypeOf(resultB.value).toBeNumber();
    expectTypeOf(resultB.error).toBeUndefined();
  });

  it("should disregard any mapped values after a result can only be a failure", () => {
    const syncFailure = Result.error(new ErrorA());
    const asyncFailure = asyncError(new ErrorA());

    const resultA = syncFailure.map((value) => {
      expectTypeOf(value).toEqualTypeOf<never>();
      return Result.ok(12);
    });
    expectTypeOf(resultA).toEqualTypeOf<Result<never, ErrorA>>();

    const resultB = syncFailure.map(async () => Result.ok(12));
    expectTypeOf(resultB).toEqualTypeOf<Result<never, ErrorA> | AsyncResult<never, ErrorA>>();

    const resultD = asyncFailure.map((value) => {
      expectTypeOf(value).toEqualTypeOf<never>();
      return Result.ok(12);
    });
    expectTypeOf(resultD).toEqualTypeOf<AsyncResult<never, ErrorA>>();
  });

  it("should disregard any recovered errors after a result can only be a success", () => {
    const syncSuccess = Result.ok(12);
    const asyncSuccess = asyncOk(12);

    const resultA = syncSuccess.recover(() => Result.error(new ErrorA()));
    expectTypeOf(resultA).toEqualTypeOf<Result<number, never>>();

    const resultB = syncSuccess.recover(async () => Result.error(new ErrorA()));
    expectTypeOf(resultB).toEqualTypeOf<Result<number, never> | AsyncResult<number, never>>();

    const resultD = asyncSuccess.recover(() => Result.error(new ErrorA()));
    expectTypeOf(resultD).toEqualTypeOf<AsyncResult<number, never>>();
  });

  it("Correctly infers the ok-value when there's some overlap with an Result instance", () => {
    // See: https://github.com/everweij/typescript-result/issues/19

    // { value: string } has some overlap with the Result type, so it seems like
    // TS is very strict with `ReturningValue<T>` and returns never. The workaround seem
    // to be to give `ExtractValue<T>` a fallback of `T`.
    const resultA = Result.ok(12).map(() => ({ value: "bar" }));

    expectTypeOf(resultA).toEqualTypeOf<Result.Ok<{ value: string }>>();

    const resultB = Result.try(() => ({ data: { value: "string" } })).map(({ data }) => data);

    expectTypeOf(resultB).toEqualTypeOf<Result<{ value: string }, Error>>();
  });
});

describe("AsyncResult", () => {
  describe("instance methods and getters", () => {
    describe("$inferValue / $inferError", () => {
      it("infers the value and error type of a result", () => {
        const result: AsyncResult<number, ErrorA> = asyncOk(42);

        expectTypeOf(result.$inferValue).toEqualTypeOf<number>();
        expectTypeOf(result.$inferError).toEqualTypeOf<ErrorA>();
      });
    });

    describe("isAsyncResult", () => {
      it("tests whether a value is an async-result", () => {
        const asyncResult = asyncOk(12);
        expect(asyncResult.isAsyncResult).toBe(true);
      });
    });

    describe("errorOrNull", async () => {
      it("returns the error on failure", async () => {
        const asyncResult = asyncError(errorA) as AsyncResult<number, ErrorA>;
        const outcome = await asyncResult.errorOrNull();

        expectTypeOf(outcome).toEqualTypeOf<ErrorA | null>();
        expect(outcome).toBe(errorA);
      });

      it("returns null on success", async () => {
        const asyncResult = asyncOk(2) as AsyncResult<number, ErrorA>;
        const outcome = await asyncResult.errorOrNull();
        expectTypeOf(outcome).toEqualTypeOf<ErrorA | null>();
        expect(outcome).toBe(null);
      });

      it("is aware whether there is a possible error or not", async () => {
        const okResult = asyncOk(42);
        expectTypeOf(okResult).toEqualTypeOf<AsyncResult<number, never>>();
        // since the error type is 'never', in this case, the error can only be null
        expectTypeOf(await okResult.errorOrNull()).toEqualTypeOf<null>();
      });
    });

    describe("getOrNull", () => {
      it("returns null on failure", async () => {
        const result: AsyncResult<number, CustomError> = asyncError(new CustomError());

        expectTypeOf(await result.getOrNull()).toEqualTypeOf<number | null>();

        expect(await result.getOrNull()).toBe(null);
      });

      it("returns the encapsulated value on success", async () => {
        const result: AsyncResult<number, CustomError> = asyncOk(2);

        expectTypeOf(await result.getOrNull()).toEqualTypeOf<number | null>();

        expect(await result.getOrNull()).toBe(2);
      });

      it("is aware whether there is a possible error or not", async () => {
        const okResult = asyncOk(42);
        expectTypeOf(await okResult).toEqualTypeOf<Result<number, never>>();
        // since the error type is 'never', in this case, the error can only be a number
        expectTypeOf(await okResult.getOrNull()).toEqualTypeOf<number>();

        const failureResult = asyncError(new CustomError());
        expectTypeOf(await failureResult).toEqualTypeOf<Result<never, CustomError>>();
        // since the value type is 'never', in this case, the value can only be a number
        expectTypeOf(await failureResult.getOrNull()).toEqualTypeOf<null>();
      });
    });

    describe("toString", () => {
      it("returns a string friendly version", () => {
        const result = asyncError(errorA);

        expect(result.toString()).toBe("AsyncResult");
      });
    });

    describe("getOrDefault", () => {
      it("returns the encapsulated value when the result is ok", async () => {
        const result = asyncOk(2);

        const outcome = await result.getOrDefault(4);

        expectTypeOf(outcome).toEqualTypeOf<number>();
        expect(outcome).toBe(2);
      });

      it("returns the provided default value when the result represents a failure", async () => {
        const result = asyncError(new CustomError()) as AsyncResult<number, CustomError>;

        const outcome = await result.getOrDefault(4);

        expectTypeOf(outcome).toEqualTypeOf<number>();
        expect(outcome).toBe(4);
      });
    });

    describe("getOrElse", () => {
      it("returns the encapsulated value when the result is ok", async () => {
        const result = asyncOk(2);

        const elseFn = vi.fn().mockReturnValue(4) as () => number;

        expect(await result.getOrElse(elseFn)).toBe(2);
        expect(elseFn).not.toHaveBeenCalled();
      });

      it("returns the result of the matching handler function for the encapsulated error type if it is a failure", async () => {
        const result = asyncError(new CustomError()) as AsyncResult<number, CustomError>;

        const outcome = await result.getOrElse((error) => {
          expectTypeOf(error).toEqualTypeOf<CustomError>();
          return 4;
        });

        expect(outcome).toBe(4);
      });

      it("also accepts an async callback", async () => {
        const result = asyncError(new CustomError()) as AsyncResult<number, CustomError>;

        const outcome = result.getOrElse(async (error) => {
          expectTypeOf(error).toEqualTypeOf<CustomError>();
          return 4;
        });

        expectTypeOf(outcome).toEqualTypeOf<Promise<number>>();
        expect(await outcome).toBe(4);
      });

      it("throws an error when the callback throws an error", async () => {
        await expect(() =>
          asyncError(errorA).getOrElse(() => {
            throw new CustomError();
          }),
        ).rejects.toThrow(CustomError);
      });
    });

    describe("getOrThrow", () => {
      it("returns the encapsulated value when the result is ok", async () => {
        const result = asyncOk(2);

        expectTypeOf(await result.getOrThrow()).toEqualTypeOf<number>();
        expect(await result.getOrThrow()).toBe(2);
      });

      it("throws the encapsulated error when the result represents a failure", async () => {
        const result = asyncError(new CustomError());

        await expect(() => result.getOrThrow()).rejects.toThrow(CustomError);
      });
    });

    describe("tapError", () => {
      it("replaces the failure with the failure of a returned async result", async () => {
        class AlertError extends Error {}
        const replaced = asyncError(new CustomError()).tapError(() => asyncError(new AlertError()));
        expectTypeOf(replaced).toEqualTypeOf<AsyncResult<never, CustomError | AlertError>>();
        const settled = await replaced;
        assertError(settled);
        expect(settled.error).toBeInstanceOf(AlertError);

        const kept = await asyncError(new CustomError()).tapError(async () => Result.ok(1));
        assertError(kept);
        expect(kept.error).toBeInstanceOf(CustomError);
      });

      it("allows you to execute a side-effect when dealing with a failure", async () => {
        const result = asyncError(errorA);

        const spy = vi.fn();

        const outcome = result.tapError((error) => {
          expectTypeOf(error).toEqualTypeOf<ErrorA>();
          spy();
        });

        expectTypeOf(outcome).toEqualTypeOf<typeof result>();
        await result;
        expect(spy).toHaveBeenCalled();
      });

      it("does not call the provided callback when dealing with a successful result", async () => {
        const result = asyncOk(1);

        const callback = vi.fn();
        await result.tapError(callback);

        expect(callback).not.toHaveBeenCalled();
      });

      it("handles async callbacks as well", async () => {
        const result = asyncError(errorA);

        const spy = vi.fn();

        const outcome = result.tapError(async (error) => {
          await sleep();
          expectTypeOf(error).toEqualTypeOf<ErrorA>();
          spy();
        });

        expectTypeOf(outcome).toEqualTypeOf<typeof result>();
        await outcome;
        expect(spy).toHaveBeenCalled();
      });

      it("handles callbacks that return a promise as well", async () => {
        const result = asyncError(errorA);

        const spy = vi.fn();

        await result.tapError(() => Promise.resolve().then(sleep).then(spy));

        expect(spy).toHaveBeenCalled();
      });

      it("throws an error when the callback throws an error", async () => {
        await expect(() =>
          asyncError(errorA).tapError(() => {
            throw new CustomError();
          }),
        ).rejects.toThrow(CustomError);
      });
    });

    describe("tap", () => {
      it("fails the chain with the failure of a returned result", async () => {
        class AuditError extends Error {}
        const audited = asyncOk(12).tap(async () => Result.error(new AuditError()));
        expectTypeOf(audited).toEqualTypeOf<AsyncResult<number, AuditError>>();
        const settled = await audited;
        assertError(settled);
        expect(settled.error).toBeInstanceOf(AuditError);

        const kept = await asyncOk(12).tap(() => asyncOk("ignored"));
        assertOk(kept);
        expect(kept.value).toBe(12);
      });

      it("allows you to execute a side-effect when dealing with a successful result", async () => {
        const result = asyncOk(12);

        const spy = vi.fn();

        const outcome = await result.tap((value) => {
          expectTypeOf(value).toEqualTypeOf<number>();
          spy();
        });

        expectTypeOf(outcome).toEqualTypeOf<Awaited<typeof result>>();
        expect(outcome).toBe(await result);
        expect(spy).toHaveBeenCalled();
      });

      it("does not call the on-success handler when the result represents a failure", async () => {
        const result = asyncError(new CustomError());

        const handler = vi.fn();
        await result.tap(handler);

        expect(handler).not.toHaveBeenCalled();
      });

      it("accepts an async callback as well", async () => {
        const result = asyncOk(12);

        const spy = vi.fn();

        const outcome = result.tap(async (value) => {
          await sleep();
          spy();
          expectTypeOf(value).toEqualTypeOf<number>();
        });

        expectTypeOf(outcome).toEqualTypeOf<typeof result>();
        expect(outcome).toBeInstanceOf(AsyncResult);
        await outcome;
        expect(spy).toHaveBeenCalled();
      });

      it("throws an error when the callback throws an error", async () => {
        await expect(() =>
          asyncOk(12).tap(() => {
            throw new CustomError();
          }),
        ).rejects.toThrow(CustomError);
      });

      it("handles callbacks that return a promise as well", async () => {
        const result = asyncOk(12);

        const spy = vi.fn();

        await result.tap(() => Promise.resolve().then(sleep).then(spy));

        expect(spy).toHaveBeenCalled();
      });
    });

    describe("map", () => {
      it("maps an encapsulated successful value to a next result using a transform function", async () => {
        const result = asyncOk(2);
        const nextResult = result.map((value) => value * 2);
        expectTypeOf(nextResult).toEqualTypeOf<AsyncResult<number, never>>();
        const resolvedResult = await nextResult;
        assertOk(resolvedResult);
        expect(resolvedResult.value).toBe(4);
      });

      it("maps an encapsulated successful value to an async-result using an async transform function", async () => {
        const result = asyncOk(2);
        const nextAsyncResult = result.map(async (value) => value * 2);
        expectTypeOf(nextAsyncResult).toEqualTypeOf<AsyncResult<number, never>>();
        expect(nextAsyncResult).toBeInstanceOf(AsyncResult);

        const nextResult = await nextAsyncResult;

        assertOk(nextResult);
        expect(nextResult.value).toBe(4);
      });

      it("lets you map over an encapsulated failed value by simply ignoring the transform function and returning the failed result", async () => {
        const result = asyncError(new CustomError()) as AsyncResult<number, CustomError>;

        const spy = vi.fn();
        const nextResult = result.map((value) => {
          spy();
          return value * 2;
        });

        expectTypeOf(nextResult).toEqualTypeOf<AsyncResult<number, CustomError>>();
        expect(spy).not.toHaveBeenCalled();

        // Async result will always return a new instance
        expect(result).not.toBe(nextResult);

        const resolvedResult = await nextResult;
        assertError(resolvedResult);
        expect(resolvedResult.error).toBeInstanceOf(CustomError);
      });

      it("flattens a returning result from the transformation", async () => {
        const result = asyncOk(2);
        const nextResult = result.map((value) => Result.ok(value * 2));
        expectTypeOf(nextResult).toEqualTypeOf<AsyncResult<number, never>>();

        const resolvedResult = await nextResult;
        assertOk(resolvedResult);
        expect(resolvedResult.value).toBe(4);
        expect(result).not.toBe(nextResult);
      });

      it("flattens a returning result from the async transformation", async () => {
        const result = asyncOk(2);
        const nextAsyncResult = result.map(async (value) => Result.ok(value * 2));
        expectTypeOf(nextAsyncResult).toEqualTypeOf<AsyncResult<number, never>>();

        const nextResult = await nextAsyncResult;

        assertOk(nextResult);
        expect(nextResult.value).toBe(4);
        expect(result).not.toBe(nextResult);
      });

      it("flattens a returning async-result from the transformation", async () => {
        const result = asyncOk(2);
        const otherAsyncResult = Result.fromAsync(Promise.resolve("some value"));

        const nextAsyncResult = result.map(() => otherAsyncResult);
        expectTypeOf(nextAsyncResult).toEqualTypeOf<AsyncResult<string, never>>();

        const nextResult = await nextAsyncResult;

        assertOk(nextResult);
        expect(nextResult.value).toBe("some value");
        expect(result).not.toBe(nextResult);
      });

      it("does not track errors thrown inside the transformation function", async () => {
        await expect(() =>
          asyncOk(2).map((): number => {
            throw new CustomError();
          }),
        ).rejects.toThrow(CustomError);
      });

      it("takes an sync generator function as a transform function", async () => {
        const asyncResult = asyncOk(1) as AsyncResult<number, ErrorA>;
        const nextAsyncResult = asyncResult.map(function* (value) {
          expectTypeOf(value).toEqualTypeOf<number>();

          const other = yield* Result.ok(2) as Result<number, ErrorB>;

          return value + other;
        });

        expectTypeOf(nextAsyncResult).toEqualTypeOf<AsyncResult<number, ErrorA | ErrorB>>();
        expect(nextAsyncResult).toBeInstanceOf(AsyncResult);

        const nextResult = await nextAsyncResult;
        assertOk(nextResult);
        expect(nextResult.value).toBe(3);
      });

      it("takes an async generator function as a transform function", async () => {
        const asyncResult = asyncOk(1) as AsyncResult<number, ErrorA>;
        const nextAsyncResult = asyncResult.map(async function* (value) {
          expectTypeOf(value).toEqualTypeOf<number>();

          const other = yield* asyncOk(2) as AsyncResult<number, ErrorB>;

          return value + other;
        });

        expectTypeOf(nextAsyncResult).toEqualTypeOf<AsyncResult<number, ErrorA | ErrorB>>();
        expect(nextAsyncResult).toBeInstanceOf(AsyncResult);

        const nextResult = await nextAsyncResult;
        assertOk(nextResult);
        expect(nextResult.value).toBe(3);
      });
    });

    describe("mapError", () => {
      it("lets you transform the error of a failed result into a new error", async () => {
        const result = asyncError(new ErrorA()) as AsyncResult<number, ErrorA>;

        const nextResult = result.mapError((error) => {
          expectTypeOf(error).toEqualTypeOf<ErrorA>();
          return new ErrorB();
        });

        expectTypeOf(nextResult).toEqualTypeOf<AsyncResult<number, ErrorB>>();

        const resolvedNextResult = await nextResult;

        assertError(resolvedNextResult);

        expect(resolvedNextResult.error).toBeInstanceOf(ErrorB);
      });

      it("throws when an exception is thrown while transforming the error", async () => {
        const fn = () =>
          asyncError(new ErrorA()).mapError(() => {
            throw new Error("boom");
          });

        await expect(fn).rejects.toThrow(/boom/);
      });

      it("ignores the operation when the result is ok", async () => {
        const result = asyncOk(2);

        const spy = vi.fn();
        const nextResult = await result.mapError(spy);

        assertOk(nextResult);
        expect(spy).not.toHaveBeenCalled();
      });
    });

    describe("recover", () => {
      it("allows you to transform a result which represents a failure into a result that represents a success", async () => {
        const result = asyncError(new CustomError());

        const recoveredResult = await result.recover((error) => {
          expectTypeOf(error).toEqualTypeOf<CustomError>();
          return 10;
        });

        expectTypeOf(recoveredResult).toEqualTypeOf<Result<number, never>>();

        assertOk(recoveredResult);
        expect(recoveredResult).not.toBe(result);
        expect(recoveredResult.value).toBe(10);
      });

      it("does not catch exceptions when the transform function throws an exception", async () => {
        const result = asyncError(new CustomError());

        const ERROR = "error";

        await expect(() =>
          result.recover((_error) => {
            throw ERROR;
          }),
        ).rejects.toThrow(ERROR);
      });

      it("gets simply ignored when the result is ok", async () => {
        const result = asyncOk(12) as AsyncResult<number, CustomError>;

        const transform = vi.fn();
        await result.recover(transform);

        expect(transform).not.toHaveBeenCalled();
      });

      it("will convert a success into an async-result when an async transform function was given", async () => {
        const result = asyncOk(12) as AsyncResult<number, CustomError>;

        const asyncResult = result.recover(async () => 24);

        expectTypeOf(asyncResult).toEqualTypeOf<AsyncResult<number, never>>();
        expect(asyncResult).toBeInstanceOf(AsyncResult);

        const resolvedAsyncResult = await asyncResult;

        // after recovery the result can only be a success, and TS knows this,
        // so we don't have to perform any assertions here
        expectTypeOf(resolvedAsyncResult.value).toEqualTypeOf<number>();

        assertOk(resolvedAsyncResult);
        expect(resolvedAsyncResult.value).toBe(12);
      });

      it("flattens to a result when the transform function returns another result", async () => {
        const result = asyncError(new CustomError());

        const recoveredResultA = await result.recover(
          () => Result.ok(12) as Result<number, ErrorA>,
        );
        expectTypeOf(recoveredResultA).toEqualTypeOf<Result<number, ErrorA>>();
        assertOk(recoveredResultA);
        expect(recoveredResultA.value).toBe(12);

        const recoveredResultB = await result.recover(
          () => Result.error(errorA) as Result<number, ErrorA>,
        );
        expectTypeOf(recoveredResultB).toEqualTypeOf<Result<number, ErrorA>>();
        assertError(recoveredResultB);
        expect(recoveredResultB.error).toEqual(errorA);
      });

      it("handles async transform functions", async () => {
        const result = asyncError(new CustomError());

        const asyncResult = result.recover(async () => Result.ok(12));
        expect(asyncResult).toBeInstanceOf(AsyncResult);
        const recoveredResult = await asyncResult;
        assertOk(recoveredResult);
        expect(recoveredResult.value).toBe(12);
      });

      it("throws an error when the callback throws an error", async () => {
        await expect(() =>
          asyncError(errorA).recover(() => {
            throw new CustomError();
          }),
        ).rejects.toThrow(CustomError);
      });

      it("supports a generator function as transform callback", async () => {
        const asyncResult = asyncError(new CustomError());

        const asyncRecoveredResult = asyncResult.recover(function* () {
          return yield* Result.ok(12);
        });
        expect(asyncRecoveredResult).toBeInstanceOf(AsyncResult);
        const resolvedRecoveredResult = await asyncRecoveredResult;
        assertOk(resolvedRecoveredResult);
        expect(resolvedRecoveredResult.value).toBe(12);
      });

      it("supports an async generator function as transform callback", async () => {
        const asyncResult = asyncError(new CustomError());

        const recoveredAsyncResult = asyncResult.recover(async function* () {
          return yield* Result.ok(12);
        });
        expect(recoveredAsyncResult).toBeInstanceOf(AsyncResult);
        const resolvedRecoveredResult = await recoveredAsyncResult;
        assertOk(resolvedRecoveredResult);
        expect(resolvedRecoveredResult.value).toBe(12);
      });
    });
  });
});

// function bla() {
// 	if (Math.random() > 0.5) {
// 		return Result.ok(42);
// 	}

// 	if (Math.random() > 0.5) {
// 		return Result.error(new ErrorB());
// 	}

// 	return Result.error(new ErrorA());
// }

// const x = bla().map((val) => val * 2);

// if (x.ok) {
// 	x; //=>
// 	expectTypeOf(x.value).toBeNumber();
// 	expectTypeOf(x.error).toBeUndefined();
// } else {
// 	x; //=>
// 	expectTypeOf(x.value).toBeUndefined();
// 	expectTypeOf(x.error).toEqualTypeOf<ErrorA | ErrorB>();
// }

it("Result.try preserves returned results when mapping exceptions", async () => {
  const run = (n: number): Result<number, "invalid"> =>
    n < 0 ? Result.error("invalid") : Result.ok(n);
  const transform = vi.fn(() => "exception" as const);
  const success = Result.try(() => run(1), transform);
  const failure = Result.try(async () => run(-1), transform);
  expectTypeOf(success).toEqualTypeOf<Result<number, "invalid" | "exception">>();
  expectTypeOf(failure).toEqualTypeOf<AsyncResult<number, "invalid" | "exception">>();
  expect(success.value).toBe(1);
  expect((await failure).error).toBe("invalid");
  expect(transform).not.toHaveBeenCalled();
});

describe("flatMap", () => {
  const parse = (n: number): Result<string, "negative"> =>
    n < 0 ? Result.error("negative") : Result.ok(String(n));

  it("chains successes and combines both error types", () => {
    const run = (input: Result<number, "missing">) => input.flatMap(parse);
    expectTypeOf(run).returns.toEqualTypeOf<Result<string, "missing" | "negative">>();
    expect(run(Result.ok(2)).map((s) => s.length)).toEqual(Result.ok(1));
    expect(run(Result.ok(-1))).toEqual(Result.error("negative"));
  });

  it("skips the callback on failure", async () => {
    const next = vi.fn(parse);
    const failure = Result.error("missing");
    expect(failure.flatMap(next)).toBe(failure);
    expect(await asyncError("missing").flatMap(next)).toEqual(failure);
    expect(next).not.toHaveBeenCalled();
  });

  it("chains synchronous and asynchronous steps on AsyncResult", async () => {
    const result = asyncOk(2)
      .flatMap(parse)
      .flatMap(async (s) => (s === "2" ? Result.error("two") : Result.ok(s.length)));
    expectTypeOf(result).toEqualTypeOf<AsyncResult<number, "negative" | "two">>();
    expect(await result).toEqual(Result.error("two"));
    expect(await asyncOk(2).flatMap((n) => asyncOk(n + 1))).toEqual(Result.ok(3));
  });

  it("propagates callback exceptions", async () => {
    const fail = (): Result<number, ErrorA> => {
      throw errorA;
    };
    expect(() => Result.ok(1).flatMap(fail)).toThrow(errorA);
    await expect(asyncOk(1).flatMap(fail)).rejects.toBe(errorA);
  });

  it("requires a Result from the callback", () => {
    // @ts-expect-error Use map for plain values.
    Result.ok(1).flatMap((n) => n + 1);
  });
});

describe("skipped transformations", () => {
  it("offers a stable async chain without invoking a skipped callback", async () => {
    const input = Result.error("bad") as Result<number, "bad">;
    const fn = vi.fn((value: number) => Promise.resolve(value + 1));
    const mapped = input.map(fn);
    expectTypeOf(mapped).toEqualTypeOf<Result.Error<"bad"> | AsyncResult<number, "bad">>();
    expect(await mapped).toBe(input);
    expect(fn).not.toHaveBeenCalled();
    expect((await Result.ok(1).map(fn)).getOrThrow()).toBe(2);
    expect((await Result.ok(1).map(() => asyncError("failed"))).errorOrNull()).toBe("failed");
  });

  it("waits for regular promise-returning actions and propagates rejections", async () => {
    const error = Error("action");
    await expect(Result.ok(1).tap(() => Promise.reject(error))).rejects.toBe(error);
    await expect(
      Result.error("x").tapError(async () => {
        throw error;
      }),
    ).rejects.toBe(error);
  });
});

it("Result.try on a generator wraps thrown non-errors", async () => {
  function* fail() {
    throw "offline";
  }
  async function* reject() {
    throw 42;
  }
  expect(Result.try(fail).errorOrNull()).toMatchObject({ cause: "offline" });
  expect((await Result.try(reject)).errorOrNull()).toMatchObject({ cause: 42 });
});

describe("Result.fn", () => {
  const divide = Result.fn("divide")(function* (a: number, b: number) {
    if (b === 0) return yield* Result.error("DivisionByZero" as const);
    return a / b;
  });
  const load = Result.fn("load")(async function* (n: number) {
    const v = yield* Result.ok(n);
    return v * 2;
  });

  it("sets name and runs sync body", () => {
    expect(divide.name).toBe("divide");
    expect(divide(4, 2)).toEqual(Result.ok(2));
    expect(divide(1, 0)).toEqual(Result.error("DivisionByZero"));
  });
  it("exposes the name as this.name", () => {
    const whoami = Result.fn("Mod.whoami")(function* () {
      expectTypeOf(this.name).toEqualTypeOf<string>();
      return this.name;
    });
    expect(whoami()).toEqual(Result.ok("Mod.whoami"));
  });
  it("works without a name and falls back to the generator name", async () => {
    const half = Result.fn(function* half(n: number) {
      return yield* Result.ok(n / 2);
    });
    expect(half.name).toBe("half");
    expect(half(4)).toEqual(Result.ok(2));
    expectTypeOf(half).returns.toEqualTypeOf<Result<number, never>>();
    const asyncOne = Result.fn(async function* (n: number) {
      return yield* Result.ok(n);
    });
    expect(await asyncOne(1)).toEqual(Result.ok(1));
    expectTypeOf(asyncOne).returns.toEqualTypeOf<AsyncResult<number, never>>();
  });
  it("supports async generators", async () => {
    expect(await load(2)).toEqual(Result.ok(4));
  });
  it("infers parameters and return types", () => {
    expectTypeOf(divide).parameters.toEqualTypeOf<[a: number, b: number]>();
    expectTypeOf(divide).returns.toEqualTypeOf<Result<number, "DivisionByZero">>();
    expectTypeOf(load).parameters.toEqualTypeOf<[n: number]>();
    expectTypeOf(load).returns.toEqualTypeOf<AsyncResult<number, never>>();
  });
});

describe("Result.filterOrFail", () => {
  it("keeps or fails on predicate", () => {
    const positive = (n: number) =>
      Result.ok(n).filterOrFail(
        (x) => x > 0,
        (x) => ({ tag: "TooSmall" as const, value: x }),
      );
    expect(positive(3)).toEqual(Result.ok(3));
    expect(positive(-1)).toEqual(Result.error({ tag: "TooSmall", value: -1 }));
    expectTypeOf(positive).returns.toEqualTypeOf<
      Result<number, { tag: "TooSmall"; value: number }>
    >();
  });

  it("narrows with a type guard", () => {
    const r = Result.ok<string | number>(1).filterOrFail(
      (x): x is number => typeof x === "number",
      () => "NotNumber" as const,
    );
    expectTypeOf(r).toEqualTypeOf<Result<number, "NotNumber">>();
    expect(r).toEqual(Result.ok(1));
  });

  it("passes existing errors through and unions error types", () => {
    const r = Result.error("Boom" as const).filterOrFail(
      () => true,
      () => "Other" as const,
    );
    expect(r).toEqual(Result.error("Boom"));
  });

  it("works on AsyncResult", async () => {
    const r = Result.gen(async function* () {
      return yield* Result.ok(-1);
    }).filterOrFail(
      (n) => n > 0,
      () => "Empty" as const,
    );
    expectTypeOf(r).toEqualTypeOf<AsyncResult<number, "Empty">>();
    expect(await r).toEqual(Result.error("Empty"));
  });
});

describe("Result.fn with a plain function", () => {
  class Bad extends TaggedError("Bad") {}
  class OutOfStock extends TaggedError("OutOfStock")<{ left: number }> {}

  const reserve = Result.fn("reserve")((quantity: number, left: number) => {
    if (quantity < 0) return Bad.fail();
    if (quantity > left) return OutOfStock.fail({ left });
    return Result.ok(left - quantity);
  });
  const load = Result.fn("load")(async (id: number) => {
    await sleep();
    if (id === 0) throw new Error("bug");
    return id === 1 ? Result.ok("Ada") : OutOfStock.fail({ left: id });
  });

  it("puts the errors of every return in one type", () => {
    expectTypeOf(reserve).toEqualTypeOf<
      (quantity: number, left: number) => Result<number, Bad | OutOfStock>
    >();
    expect(reserve.name).toBe("reserve");
    assertOk(reserve(1, 3));
    expect(reserve(1, 3).value).toBe(2);
    expect(reserve(-1, 3).error).toBeInstanceOf(Bad);
    expect(reserve(4, 3).error).toMatchObject({ _tag: "OutOfStock", left: 3 });
  });

  it("gives an AsyncResult for an async function, which does not catch", async () => {
    expectTypeOf(load).toEqualTypeOf<(id: number) => AsyncResult<string, OutOfStock>>();
    expect(Result.isAsyncResult(load(1))).toBe(true);
    expect(
      await load(1)
        .map((name) => name.length)
        .getOrThrow(),
    ).toBe(3);
    expect((await load(2)).error).toBeInstanceOf(OutOfStock);
    await expect(load(0)).rejects.toThrow("bug");
  });

  it("gives an AsyncResult for a function that returns one", async () => {
    const both = Result.fn("both")((id: number) => load(id));
    expectTypeOf(both).toEqualTypeOf<(id: number) => AsyncResult<string, OutOfStock>>();
    expect((await both(1)).value).toBe("Ada");
  });

  it("takes the name of the function, and gives it as this.name", () => {
    const named = Result.fn(function check(this: { readonly name: string }) {
      return Result.ok(this.name);
    });
    expect(named.name).toBe("check");
    expect(named().value).toBe("check");
  });

  it("works as a step, and does not take a value that is not a result", () => {
    const twice = Result.fn("twice")(function* (left: number) {
      return yield* reserve(1, yield* reserve(1, left));
    });
    expectTypeOf(twice).toEqualTypeOf<(left: number) => Result<number, Bad | OutOfStock>>();
    expect(twice(3).value).toBe(1);
    expect(twice(1).error).toBeInstanceOf(OutOfStock);
    // @ts-expect-error A plain function returns a result.
    Result.fn("value")((n: number) => n);
  });
});
