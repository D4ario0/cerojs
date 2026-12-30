import { REDACTED, toLog } from "./to-log.ts";

/**
 * A secret that shows as `[Redacted]` in strings, JSON, the console and logs. With a `label`, it shows as
 * `[Redacted:label]`. Call `reveal()` where you use the secret.
 *
 * `Redacted` prevents accidents, but any code can call `reveal`. A `structuredClone` gives `{}`, without the
 * secret. After storage or a queue, wrap the value again.
 *
 * To choose what your own class shows in logs, give the class a `[Redacted.toLog]()` method. A field that you add
 * later stays out of the logs until the method returns it. If the method throws, the log shows `[Redacted]`.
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
  /** The key of the method that returns what the logger writes instead of the object. */
  static readonly toLog: typeof toLog = toLog;

  readonly #value: T;
  readonly #text: string;

  private constructor(value: T, label: string | undefined) {
    this.#value = value;
    this.#text = label ? `[Redacted:${label}]` : REDACTED;
  }

  /** Wrap a secret. `label` names the secret in the printed text. Default: no label. */
  static make<T>(value: T, options: { readonly label?: string } = {}): Redacted<T> {
    return new Redacted(value, options.label);
  }

  /** Return the wrapped secret. */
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
