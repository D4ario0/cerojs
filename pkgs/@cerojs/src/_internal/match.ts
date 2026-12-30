// Exhaustive `_tag` dispatch shared by Result, TaggedError and matchError.
import type { Unknown } from "../tagged-error.ts";

/**
 * A value discriminated by a string tag.
 *
 * @category types
 */
export type Tagged = { readonly _tag: string };
/**
 * Exhaustive handlers with a narrowed argument per tag.
 *
 * @category types
 */
export type Handlers<E extends Tagged> = {
  [K in E["_tag"]]: (error: Extract<E, { _tag: K }>) => unknown;
};
type HandlerMap = Record<string, (error: never) => unknown>;
type Input<H extends HandlerMap> = {
  [K in keyof H]: { readonly _tag: K } & (Parameters<H[K]> extends []
    ? unknown
    : Parameters<H[K]>[0]);
}[keyof H];
/**
 * Union of all handler return types.
 *
 * @category types
 */
export type Output<H> = H[keyof H] extends (...args: never[]) => infer R ? R : never;

/** Run the case named `key`. The public signatures correlate each key with its case's argument. */
export function dispatch(key: string, payload: unknown, cases: object): unknown {
  if (!Object.hasOwn(cases, key))
    throw new TypeError(`match has no case for ${key}`, { cause: payload });
  return (cases as Record<string, (payload: unknown) => unknown>)[key]!(payload);
}

/**
 * Call the handler whose key is the `_tag` of the value, and return what the handler returns. The value can be a
 * plain object, or an instance of a tagged class or tagged error.
 *
 * @param error - The value to match.
 * @param handlers - One handler for every possible tag in the union.
 * @returns The selected handler's return value.
 * @throws `TypeError` if the tag has no handler, which only happens in code without types. `matchError` does not
 * catch what a handler throws.
 *
 * @category matching
 */
export function match<E extends Tagged, H extends Handlers<E>>(error: E, handlers: H): Output<H>;
/**
 * Make a function that calls the handler for the `_tag` of its argument. The parameter type of each handler
 * decides which fields the argument must have.
 * @throws The returned matcher throws `TypeError` if a tag has no handler, in code without types.
 */
export function match<H extends HandlerMap>(handlers: H): (error: Input<H>) => Output<H>;
/**
 * Build an exhaustive matcher with an explicit error union and return type.
 *
 * @typeParam E - The union of tagged values the matcher accepts.
 * @typeParam R - The return type required of every handler.
 * @throws The returned matcher throws `TypeError` if a tag has no handler, in code without types.
 */
export function match<E extends Tagged, R>(handlers: {
  [K in E["_tag"]]: (error: Extract<E, { _tag: K }>) => R;
}): (error: E) => R;
export function match(first: Tagged | HandlerMap, handlers?: HandlerMap): unknown {
  if (handlers) return dispatch((first as Tagged)._tag, first, handlers);
  return (error: Tagged) => dispatch(error._tag, error, first);
}

type OkCase<Value> = [Value] extends [never] ? {} : { Ok: (value: Value) => unknown };
type UnknownTag = { readonly _tag: "Unknown" };
type Named<Err> = Exclude<Extract<Err, Tagged>, UnknownTag>;
// An `Unknown` that is already in the error union is passed on as it is, so its cause can be anything.
type UnknownCause<Err> = [Extract<Err, UnknownTag>] extends [never] ? Err : unknown;
type AllCases<Value, Err> = OkCase<Value> &
  Handlers<Named<Err>> & { Unknown: (error: Unknown<UnknownCause<Err>>) => unknown };

/**
 * Every case `match` accepts. {@link CheckCases} decides which ones `match` requires.
 *
 * @category types
 */
export type Cases<Value, Err> = Partial<AllCases<Value, Err>>;

/**
 * Requires `Ok`, plus either `Unknown` or a case for every tag. Errors without a tag need `Unknown`.
 * Rejects cases that cannot occur, such as one left behind after someone removed its error.
 */
export type CheckCases<C, Value, Err> = {
  [K in Exclude<keyof C, keyof AllCases<Value, Err>>]: never;
} & OkCase<Value> &
  ("Unknown" extends keyof C
    ? {}
    : [Exclude<Err, Named<Err>>] extends [never]
      ? Handlers<Named<Err>>
      : AllCases<Value, Err>);
