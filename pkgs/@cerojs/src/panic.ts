import { hasBrand } from "./_internal/brand.ts";
import { errorToJSON } from "./_internal/errors.ts";

/**
 * A defect: a bug, or a state that you believe is impossible.
 *
 * A `Result` is for failures that a caller can handle, such as an order that does not exist. A caller cannot handle
 * a broken invariant: only a code change fixes it. Throw a `Panic` for a broken invariant. Then a log or an error
 * handler can use `Panic.is` to tell your detected defect from other exceptions.
 *
 * `Panic` is not part of any type: no `Result` carries a `Panic`, and `match` has no case for it. The `match` and
 * `map` methods of a result do not catch a `Panic`. cerojs never throws a `Panic`.
 *
 * Do not throw a `Panic` inside the function that you pass to `Result.try`. `Result.try` catches every exception,
 * including a `Panic`.
 *
 * @example
 * ```ts
 * import { Panic } from "cerojs";
 *
 * function shippingCents(country: "ES" | "FR") {
 *   switch (country) {
 *     case "ES":
 *       return 400;
 *     case "FR":
 *       return 700;
 *     default:
 *       throw new Panic("A country without a shipping price", country);
 *   }
 * }
 *
 * try {
 *   shippingCents("ES");
 * } catch (error) {
 *   if (!Panic.is(error)) throw error;
 *   console.error(error.message, error.cause);
 * }
 * ```
 *
 * @category errors
 */
export class Panic extends Error {
  /** The native error name used in stack traces. */
  override readonly name = "Panic";
  /** The literal discriminant for a panic. */
  readonly _tag = "Panic";

  /** @internal */
  get "~cerojs"(): "Panic" {
    return "Panic";
  }

  /**
   * Create a panic that retains the original thrown value.
   *
   * @param message - Description of the failed operation.
   * @param cause - The original thrown value or rejection reason.
   */
  constructor(message: string, cause: unknown) {
    super(message, { cause });
  }

  /** Return the tag, name, message, stack and the serialized cause chain for `JSON.stringify`. */
  toJSON(): Record<string, unknown> {
    return errorToJSON(this);
  }

  /** Narrow an unknown value to a {@link Panic}. It also recognizes a `Panic` from another copy of cerojs. */
  static is(value: unknown): value is Panic {
    return hasBrand(value, "Panic");
  }
}

/**
 * Standalone form of {@link Panic.is} for use in catch blocks and predicates.
 *
 * @category inspection
 */
export const isPanic = /* @__PURE__ */ (() => Panic.is)();
