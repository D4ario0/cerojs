import type { AnyTaggedError } from "../tagged-error.ts";

/**
 * A result as a plain object, which structured clone and JSON can carry. The plain object holds the fields of the
 * error, but this type does not list them. `Result.deserialize` gives the fields back through the class of the
 * error.
 */
export type Serialized<Value, Tag extends string> =
  | { readonly ok: true; readonly value: Value }
  | { readonly ok: false; readonly error: { readonly _tag: Tag } };

type IsInstance<Value> = 0 extends 1 & Value
  ? false
  : Value extends { readonly _tag: string; readonly match: unknown }
    ? true
    : false;

/**
 * What `Result.serialize` gives. RPC refuses an instance of a `TaggedClass`. So for such a value, `Reply` is a
 * type that
 * `Result.deserialize` does not take. The name of that type says what to do.
 */
export type Reply<Value, Tag extends string> =
  true extends IsInstance<Value>
    ? { readonly "Send its data: result.map(value => ({ ...value }))": true }
    : Serialized<Value, Tag>;

/** A class made with `TaggedError`. */
export type ErrorClass = { readonly _tag: string } & (abstract new (
  ...args: never[]
) => AnyTaggedError);

/** Requires a class for every tag the result can fail with, and names the missing ones. */
export type CoversTags<Tag extends string, Classes extends readonly ErrorClass[]> = [
  Exclude<Tag, Classes[number]["_tag"]>,
] extends [never]
  ? unknown
  : { readonly missingErrorClass: Exclude<Tag, Classes[number]["_tag"]> };

export type ErrorOf<Tag extends string, Classes extends readonly ErrorClass[]> = Extract<
  InstanceType<Classes[number]>,
  { readonly _tag: Tag }
>;

/**
 * The tag, fields and message of an error. `cause` and `stack` stay behind. One without a tag, which only code
 * without types can give, goes as `Unknown`, and is a `DeserializeError` on the other side.
 */
export function toFields(error: AnyTaggedError): { readonly _tag: string } {
  if (typeof error?._tag !== "string") return { _tag: "Unknown" };
  const { name: _, ...fields } = error as unknown as { name: string; _tag: string };
  return error.message ? ({ ...fields, message: error.message } as { _tag: string }) : fields;
}
