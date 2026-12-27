import { Result } from "./result.ts";

/**
 * Operations that share their dependencies.
 *
 * Functions that all take the same `db` and `mailer` end up passing them around, and a global one breaks on
 * Workers, where they come with the request. Here they go in once, and in a test you pass others.
 *
 * Extend it with what the service needs, create one with `make`, and read them as `this.deps`. `this.gen` runs
 * a method as `Result.fn` does, with the service as `this`.
 *
 * There is no container: the caller creates the clients and closes them, and the service only uses them.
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
  /** What the service was made with: its clients, and anything else it needs. */
  protected readonly deps: Readonly<Dependencies>;

  constructor(deps: Dependencies) {
    this.deps = deps;
  }

  /** Create one, without `new`. */
  static make<S, Args extends unknown[]>(
    this: new (...args: Args) => S,
    ...args: NoInfer<Args>
  ): S {
    return new this(...args);
  }

  /** Run a generator with the service as its `this`. What it throws is a bug, and is not caught. */
  protected gen<T extends Generator | AsyncGenerator>(body: (this: this) => T) {
    return Result.gen(this, body);
  }
}
