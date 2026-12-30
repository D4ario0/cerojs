import { Result } from "./result.ts";

/**
 * Operations that share their dependencies.
 *
 * Functions that use the same `db` and `mailer` must pass both from call to call. A global client breaks on
 * Workers, where clients come with each request. A `Service` receives its dependencies once, and a test passes
 * other ones.
 *
 * Extend `Service` with the type of the dependencies, create an instance with `make`, and read `this.deps`.
 * `this.gen` runs a generator as `Result.gen` does, with the service as `this`.
 *
 * There is no container. The caller creates the clients and closes them, and the service only uses the clients.
 *
 * @example
 * ```ts
 * import { Service, TaggedError, type AsyncResult } from "cerojs";
 *
 * class NotFound extends TaggedError("NotFound")<{ id: number }> {}
 *
 * class Greeter extends Service<{
 *   findName: (id: number) => AsyncResult<string, NotFound>;
 *   greeting: string;
 * }> {
 *   greet(id: number) {
 *     return this.gen(async function* () {
 *       const name = yield* this.deps.findName(id);
 *       return `${this.deps.greeting} ${name}`;
 *     });
 *   } // AsyncResult<string, NotFound>
 * }
 *
 * declare const findName: (id: number) => AsyncResult<string, NotFound>;
 * Greeter.make({ findName, greeting: "Hi" }).greet(1);
 * ```
 */
export abstract class Service<Dependencies extends object> {
  /** The object that you passed to `make`: the clients and other dependencies of the service. */
  protected readonly deps: Readonly<Dependencies>;

  constructor(deps: Dependencies) {
    this.deps = deps;
  }

  /** Create a service, without `new`. */
  static make<S, Args extends unknown[]>(
    this: new (...args: Args) => S,
    ...args: NoInfer<Args>
  ): S {
    return new this(...args);
  }

  /**
   * Write a method as a list of steps that can fail: `Result.gen`, with the service as `this`, so that the
   * generator can read `this.deps`.
   *
   * `yield*` takes the value out of a step, or stops the method with the failure of the step. TypeScript infers the
   * return type with the errors of all steps. With `async function*` the method returns an `AsyncResult`.
   *
   * `gen` does not catch exceptions from the generator, because an exception is a bug. Use `Result.try` around code
   * that throws.
   */
  protected gen<T extends Generator | AsyncGenerator>(body: (this: this) => T) {
    return Result.gen(this, body);
  }
}
