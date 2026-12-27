import { REDACTED, toLog } from "./to-log.ts";

/**
 * A secret that prints as `[Redacted]` in text, JSON, the console and logs. Read it with `reveal()`
 * where it is used. It prevents accidents, not code that calls `reveal`.
 *
 * To choose what your own class shows in logs, give it a `[Redacted.toLog]()` method. A field added to
 * the class later then stays out of the logs until you list it. If the method throws, the log has
 * `[Redacted]`.
 *
 * @example
 * ```ts
 * import { Redacted } from "cerojs/logging";
 *
 * const apiKey = Redacted.make("sk-123", { label: "stripe" });
 * `${apiKey}`; // "[Redacted:stripe]"
 * apiKey.reveal(); // "sk-123"
 *
 * class User {
 *   constructor(readonly id: string, readonly email: string) {}
 *   [Redacted.toLog]() {
 *     return { id: this.id };
 *   }
 * }
 * ```
 */
export class Redacted<out T = string> {
  /** The key of the method that returns what to log instead of the object. */
  static readonly toLog: typeof toLog = toLog;

  readonly #value: T;
  readonly #text: string;

  private constructor(value: T, label: string | undefined) {
    this.#value = value;
    this.#text = label ? `[Redacted:${label}]` : REDACTED;
  }

  /** Wrap a secret. `label` says which one it is where it is printed. */
  static make<T>(value: T, options: { readonly label?: string } = {}): Redacted<T> {
    return new Redacted(value, options.label);
  }

  /** The secret itself. */
  reveal(): T {
    return this.#value;
  }

  toString(): string {
    return this.#text;
  }

  toJSON(): string {
    return this.#text;
  }

  [toLog](): string {
    return this.#text;
  }

  /** @internal What `console.log` shows in Node and workerd. */
  [/* @__PURE__ */ Symbol.for("nodejs.util.inspect.custom")](): string {
    return this.#text;
  }
}
