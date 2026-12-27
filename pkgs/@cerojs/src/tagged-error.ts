/**
 * Native errors with literal tags and readonly payloads.
 * Every error is yieldable: `yield* error` inside `Result.gen` stops with it as the failure.
 * Outside a generator, `return Missing.fail({ id })` returns the failed `Result`.
 * Use `Panic` for defects outside the expected failure channel.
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

/** Native error behavior: payload fields, serialization and `yield*`. */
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
   * Create an error of this class. The same as `new`, and reads better after `yield*`. Call it on
   * the class: `error => Missing.make(error)`, not a detached `Missing.make`.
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
   * Return the payload, tag, name, message, stack and cause for `JSON.stringify`, so any logger
   * or `JSON.stringify(error)` keeps the tag and fields. An Error cause is serialized the same
   * way down the chain, keeping a tagged cause's `_tag` and payload. A cause that repeats in the
   * chain becomes `"[Circular]"`. Other causes pass through unchanged. Do not put
   * secrets in an error: every field is serialized.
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

/** Shared native Error behavior inherited by every class created with {@link TaggedError}. */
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
   * Run the case for this error's tag. TypeScript requires a case for every variant, or `Unknown`
   * for the ones you do not name, which receives an {@link Unknown} with this error as its `cause`.
   * Exceptions thrown by a case are not caught.
   *
   * @throws `TypeError` if an untyped error reaches it without a case.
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

/** `match` uses these names for success and for failures without a case. */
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
 * Check whether a value inherits from a tagged error class.
 * A plain object with a matching `_tag` fails this check. Also available as `TaggedError.is`.
 *
 * @category inspection
 */
export function isTaggedError(value: unknown): value is AnyTaggedError {
  return hasBrand(value, "TaggedError");
}

/**
 * A class for one way to fail: a native `Error` with a name and typed fields.
 *
 * `new Error("Upgrade needed")` says it to a person. This says it to the compiler too: which failure it is, in
 * `_tag`, and what its handler needs, in fields. That is how `match` can ask for each one.
 *
 * @param tag - A distinct name for this failure variant. Also used as the error's `name`.
 * @returns A class to extend with an optional payload type.
 *
 * @remarks
 * In a generator, stop with `return yield* Missing.make({ id })`. In a plain function, `return Missing.fail({ id })`
 * gives the failed `Result`, and `Result.fn` around it keeps the type in one piece. For an error you already have, use `Result.error(error)`.
 *
 * Declare `message` and `cause` in the payload to populate the native Error fields.
 * The tags `Ok` and `Unknown` are reserved for `match`. Keys such as `_tag`, `name`, `match` and `toJSON` are reserved.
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
 * A failure nobody named. `match` creates one for its `Unknown` case, and you can create one for a
 * thrown value you cannot classify: `Unknown.make({ cause })`. The original is in `cause`.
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
  /** The error that had no case of its own. */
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
 * What arrived is not a serialized result, or its error is of a class that is not in the list. The two sides
 * disagree, for example during a deploy, when one of them is already the new version.
 */
export class DeserializeError
  extends /* @__PURE__ */ TaggedError("DeserializeError")<{
    message: string;
    /** The `_tag` that has no class, if there is one. */
    tag: string | undefined;
    cause?: unknown;
  }> {}
