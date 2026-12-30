/**
 * Native errors with literal tags and readonly payloads.
 *
 * You can use `yield*` on every error: inside `Result.gen`, `yield* error` stops with the error as the failure.
 * Outside a generator, `return Missing.fail({ id })` returns the failed `Result`.
 * Use `Panic` for defects, which are not expected failures.
 *
 * @example
 * ```ts
 * import { TaggedError } from "cerojs";
 *
 * class Missing extends TaggedError("Missing")<{ id: number }> {}
 * Missing.is(Missing.make({ id: 7 })); // true
 * ```
 * @module
 */

import type { Result } from "./result.ts";
import { ResultFactory } from "./_internal/result-typescript/result.ts";
import { hasBrand } from "./_internal/brand.ts";
import { defineFields, type Args } from "./_internal/fields.ts";
import { errorToJSON } from "./_internal/errors.ts";
import {
  dispatch,
  match as matchError,
  type Cases,
  type CheckCases,
  type Output,
} from "./_internal/match.ts";

export { matchError };

type Failure<E> = { error: E; async: false };

/** The behavior of every tagged error: payload fields, serialization and `yield*`. */
class ErrorBase extends Error {
  /** The supplied message, or an empty string when omitted. */
  declare readonly message: string;
  /** The original failure supplied through the native Error options. */
  declare readonly cause?: unknown;

  constructor(props?: { message?: string; cause?: unknown }) {
    super(props?.message, props);
    this.name = new.target.name;
    defineFields(this, props, true);
  }

  /**
   * Create an error of this class. `make` does the same as `new`, and reads better after `yield*`. Call `make` on
   * the class: `error => Missing.make(error)`. Do not pass `Missing.make` alone as a callback.
   */
  static make<A extends unknown[], T extends ErrorBase>(
    this: new (...args: A) => T,
    ...args: NoInfer<A>
  ): T {
    return new this(...args);
  }

  /**
   * Create an error of this class as a failed `Result`, to return from a plain function:
   * `return Missing.fail({ id })`. In a generator use `yield* Missing.make({ id })`, and for an error
   * you already have `Result.error(error)`.
   */
  static fail<A extends unknown[], T extends ErrorBase>(
    this: new (...args: A) => T,
    ...args: NoInfer<A>
  ): Result.Error<T> {
    return ResultFactory.error(new this(...args));
  }

  /** Check whether a value is an instance of this specific error class. */
  static is<T extends ErrorBase>(
    this: abstract new (...args: never[]) => T,
    value: unknown,
  ): value is T {
    return value instanceof this;
  }

  /**
   * Return the payload, tag, name, message, stack and cause for `JSON.stringify`. So a logger that calls
   * `JSON.stringify(error)` keeps the tag and fields. `toJSON` serializes each `Error` in the cause chain the same
   * way, and keeps the `_tag` and payload of a tagged cause. An error that repeats in the chain becomes
   * `"[Circular]"`. A cause that is not an `Error` stays unchanged. Do not put secrets in an error: `toJSON`
   * serializes every field.
   */
  toJSON(): Record<string, unknown> {
    return errorToJSON(this);
  }

  /** Delegate with `yield* error` in `Result.gen` to stop with this error as the failure. */
  *[Symbol.iterator](): Generator<Failure<this>, never, unknown> {
    return yield* ResultFactory.error(this);
  }
}

export type ValidProps<P, Base> = {
  [K in keyof P]: K extends "message"
    ? string
    : K extends "cause"
      ? unknown
      : K extends keyof Base
        ? never
        : unknown;
};

/** The base class of every class created with {@link TaggedError}. */
class TaggedErrorBase<Tag extends string = string> extends ErrorBase {
  /** The literal discriminant used by `match` and {@link matchError}. */
  readonly _tag: Tag;
  /** The native error name, equal to `_tag`. */
  override readonly name: Tag;

  /** @internal */
  get "~cerojs"(): "TaggedError" {
    return "TaggedError";
  }

  constructor(tag: Tag, props?: object) {
    super(props);
    if (props && Object.hasOwn(props, "_tag")) throw new TypeError("Reserved property: _tag");
    this.name = tag;
    this._tag = tag;
  }

  /**
   * Run the case for this error's tag. TypeScript requires a case for every tag, or an `Unknown` case. The
   * `Unknown` case handles the tags without a case. It receives an {@link Unknown} with this error as its `cause`.
   * `match` does not catch exceptions from a case.
   *
   * @throws `TypeError` if an error has no case, which only happens in code without types.
   */
  match<This extends TaggedErrorBase, C extends Cases<never, This>>(
    this: This,
    cases: C & CheckCases<C, never, This>,
  ): Output<C> {
    return matchFailure(this, cases) as Output<C>;
  }
}

/**
 * A tagged error with an unknown tag and payload. Narrow it with a concrete class guard.
 *
 * @category types
 */
export type AnyTaggedError = TaggedErrorBase;
/**
 * An instance of a tagged error with a readonly payload.
 *
 * @typeParam Tag - The literal value of both `name` and `_tag`.
 * @typeParam Props - Additional fields stored on the error.
 *
 * @category types
 */
export type TaggedErrorInstance<
  Tag extends string,
  Props extends object = {},
> = TaggedErrorBase<Tag> & Readonly<Props>;

/**
 * The generic error constructor returned by {@link TaggedError} for a given tag.
 *
 * @category types
 */
export interface TaggedErrorClass<Tag extends string> {
  /** The tag of the errors this class creates. */
  readonly _tag: Tag;
  /** Construct an error. The payload is optional when all its fields are optional. */
  new <P extends object & ValidProps<P, TaggedErrorBase> = {}>(
    ...args: Args<P>
  ): TaggedErrorInstance<Tag, P>;
  /** Create an error of this class, without `new`. */
  make: typeof TaggedErrorBase.make;
  /** Create an error of this class as a failed `Result`. */
  fail: typeof TaggedErrorBase.fail;
  /** Narrow an unknown value to an instance of the receiving class. */
  is: typeof TaggedErrorBase.is;
}

/** `match` uses `Ok` for success, and `Unknown` for failures without a case. */
type NotReserved<Tag> = Tag extends "Ok" | "Unknown" ? never : unknown;

function makeTaggedError<Tag extends string>(tag: Tag & NotReserved<Tag>): TaggedErrorClass<Tag> {
  return class extends TaggedErrorBase<Tag> {
    static readonly _tag = tag;

    constructor(props?: object) {
      super(tag, props);
    }
  } as TaggedErrorClass<Tag>;
}

/**
 * Whether a value is an instance of any class made with `TaggedError`, also from another copy of cerojs in the same
 * bundle. In a `catch`, or for an unknown value, call `isTaggedError` before you read `_tag`.
 *
 * A plain object with a `_tag` is not a tagged error. To test for one class, use `Missing.is(value)`. You can also
 * call `isTaggedError` as `TaggedError.is`.
 *
 * @example
 * ```ts
 * import { isTaggedError } from "cerojs";
 *
 * function describe(thrown: unknown) {
 *   return isTaggedError(thrown) ? `${thrown._tag}: ${thrown.message}` : "Unexpected";
 * }
 * ```
 *
 * @category inspection
 */
export function isTaggedError(value: unknown): value is AnyTaggedError {
  return hasBrand(value, "TaggedError");
}

/**
 * Create a class for one kind of failure: a native `Error` with a name and typed fields.
 *
 * The message of `new Error("Upgrade needed")` informs only a person. A tagged error also informs the compiler:
 * `_tag` names the failure, and typed fields hold the data for the handler. So `match` can require a case for each
 * failure.
 *
 * @param tag - A distinct name for this failure variant. Also used as the error's `name`.
 * @returns A class to extend with an optional payload type.
 *
 * @remarks
 * In a generator, stop with `return yield* Missing.make({ id })`. In a plain function, `return Missing.fail({ id })`
 * returns the failed `Result`. Wrap the function in `Result.fn` to get one `Result` type. For an error that already
 * exists, use `Result.error(error)`.
 *
 * Declare `message` and `cause` in the payload to populate the native Error fields.
 * `match` reserves the tags `Ok` and `Unknown`. The class reserves keys such as `_tag`, `name`, `match` and `toJSON`.
 * Use `TaggedError.is(value)` for any tagged error and `Missing.is(value)` for one class.
 *
 * @throws The returned constructor throws `TypeError` if a payload field conflicts with a reserved property.
 *
 * @example
 * ```ts
 * import { Result, TaggedError } from "cerojs";
 *
 * class Missing extends TaggedError("Missing")<{ id: string }> {}
 * class Denied extends TaggedError("Denied") {}
 *
 * function describe(error: Missing | Denied) {
 *   return error.match({
 *     Missing: e => `Unknown item ${e.id}`,
 *     Denied: () => "Access denied",
 *   });
 * }
 *
 * const result = Result.gen(function* () {
 *   yield* Missing.make({ id: "42" });
 * });
 * if (!result.ok) console.log(describe(result.error)); // "Unknown item 42"
 * ```
 *
 * @category construction
 */
export const TaggedError = /* @__PURE__ */ Object.assign(makeTaggedError, { is: isTaggedError });

/**
 * A failure without a name of its own. `match` creates an `Unknown` for its `Unknown` case. You can also create one
 * for a thrown value that you cannot classify: `Unknown.make({ cause })`. The original value is in `cause`.
 *
 * @example
 * ```ts
 * import { Result, TaggedError } from "cerojs";
 *
 * class NotFound extends TaggedError("NotFound") {}
 * class Offline extends TaggedError("Offline") {}
 * declare const user: Result<{ name: string }, NotFound | Offline>;
 *
 * const status = user.match({
 *   Ok: () => 200,
 *   NotFound: () => 404,
 *   Unknown: e => {
 *     console.error(e); // e.cause is the Offline error
 *     return 500;
 *   },
 * });
 * ```
 *
 * @category errors
 */
export class Unknown<Cause = unknown>
  extends /* @__PURE__ */ (makeTaggedError<string>("Unknown") as TaggedErrorClass<"Unknown">)<{
    cause: unknown;
  }>
{
  /** The original error or thrown value. */
  declare readonly cause: Cause;
}

/**
 * Create an error of `Class` from its fields without running its constructor, which may take other
 * arguments. It is a native error and an instance of `Class`, with a new stack.
 */
export function rebuild(
  Class: Function,
  { _tag, ...fields }: { readonly _tag: string },
): AnyTaggedError {
  const error: AnyTaggedError = Reflect.construct(TaggedErrorBase, [_tag, fields], Class);
  // V8 leaves the stack empty when the constructor of `Class` does not run.
  (Error as { captureStackTrace?: (target: object, below: Function) => void }).captureStackTrace?.(
    error,
    rebuild,
  );
  return error;
}

/** Dispatch a failure to the case for its tag, or to `Unknown` when there is none. */
export function matchFailure(error: unknown, cases: object): unknown {
  const tag = (error as { _tag?: unknown } | null | undefined)?._tag;
  if (typeof tag === "string" && (Object.hasOwn(cases, tag) || !Object.hasOwn(cases, "Unknown"))) {
    return dispatch(tag, error, cases);
  }
  return dispatch("Unknown", new Unknown({ cause: error }), cases);
}

/**
 * `Result.deserialize` could not rebuild the result. There are three causes:
 *
 * - The data is not a serialized result.
 * - The class of its error is not in the list that you passed.
 * - The error class rejects the fields.
 *
 * The first two usually mean that the two sides disagree, for example during a deploy.
 */
export class DeserializeError
  extends /* @__PURE__ */ TaggedError("DeserializeError")<{
    message: string;
    /** The `_tag` of the error in the data. `undefined` when the data is not a serialized result. */
    tag: string | undefined;
    cause?: unknown;
  }> {}
