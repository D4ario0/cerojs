import { Result } from "./result.ts";
import type { TaggedValue } from "./tagged-class.ts";
import { TaggedError } from "./tagged-error.ts";

/**
 * The data is not one of the variants: there is nothing yet, or it is of a variant you renamed or removed, which
 * can still be in storage.
 */
export class UnknownVariant
  extends /* @__PURE__ */ TaggedError("UnknownVariant")<{
    message: string;
    /** The `_tag` it has, if any. */
    tag: string | undefined;
    /** What the class of the variant threw, when it refused the data. */
    cause?: unknown;
  }> {}

/** A class made with `TaggedClass`. */
export type VariantClass = { readonly _tag: string; new (...args: any[]): TaggedValue };

/** What {@link TaggedUnion} returns. */
export interface TaggedUnionOf<Classes extends readonly VariantClass[]> {
  /** The classes, such as for `Fsm.define`. */
  readonly variants: Classes;
  /**
   * The constructor for when only the tag says which class it is, as with a row, JSON or what arrives over RPC. It
   * calls the one of that class with the data. It does not check the fields: read data you do not trust with a schema first. A value comes back as it is.
   */
  from(data: unknown): Result<InstanceType<Classes[number]>, UnknownVariant>;
  /** Whether a value was made by one of the classes. Plain data with the same `_tag` was not. */
  is(value: unknown): value is InstanceType<Classes[number]>;
}

type Duplicate<Classes> = Classes extends readonly [
  infer First extends VariantClass,
  ...infer Rest extends readonly VariantClass[],
]
  ? Extract<First["_tag"], Rest[number]["_tag"]> | Duplicate<Rest>
  : never;

/**
 * The tags of the classes that `from` cannot make from their data: it calls the constructor with it, and theirs
 * takes something else.
 */
export type OwnConstructor<Class> = Class extends {
  readonly _tag: infer Tag;
  new (...args: infer Args): infer Value;
}
  ? Args extends []
    ? never
    : [Value] extends Args
      ? never
      : Tag
  : never;

type Broken<Classes extends readonly VariantClass[]> =
  | Duplicate<Classes>
  | OwnConstructor<Classes[number]>;

/**
 * Two of the classes have the same tag, or one has a constructor of its own. Only for the types.
 * @internal
 */
export function TaggedUnion<const Classes extends readonly VariantClass[]>(
  variants: Classes & ([Broken<Classes>] extends [never] ? never : unknown),
): {
  readonly "These tags are there twice, or their class has its own constructor": Broken<Classes>;
};
/**
 * The classes of a value that is one of several, in one place. A type such as `Free | Pro` is gone when the code
 * runs, so it cannot tell which class the data from storage belongs to. This can, with `from`.
 *
 * The classes are those of `TaggedClass`, with their methods. When the variants only have data, `TaggedEnum`
 * writes the classes for you.
 *
 * @example
 * ```ts
 * import { TaggedClass, TaggedUnion } from "cerojs";
 *
 * class Free extends TaggedClass("Free") {}
 * class Pro extends TaggedClass("Pro")<{ seats: number }> {
 *   get priceCents() {
 *     return this.seats * 1_200;
 *   }
 * }
 * const Tier = TaggedUnion([Free, Pro]);
 * type Tier = TaggedUnion.Infer<typeof Tier>; // Free | Pro
 *
 * const price = (tier: Tier) => tier.match({
 *   Free: () => 0,
 *   Pro: pro => pro.priceCents,
 * });
 *
 * Tier.from({ _tag: "Pro", seats: 5 }).match({
 *   Ok: price, // 6000
 *   UnknownVariant: e => e.message,
 * });
 * ```
 *
 * @remarks
 * Each class needs a tag of its own, and the constructor of `TaggedClass`: `from` calls it with the data, and one
 * that takes `(seats: number)` would get all of it as `seats`. When a class breaks a rule, what you get has no
 * `from`, `is` or `variants`, so using it does not compile. To make a value from other arguments, write a
 * static method that calls `make`.
 */
export function TaggedUnion<const Classes extends readonly VariantClass[]>(
  variants: Classes,
): TaggedUnionOf<Classes>;
export function TaggedUnion(variants: readonly VariantClass[]): unknown {
  const is = (value: unknown) => variants.some((Class) => value instanceof Class);

  return {
    variants,
    is,
    from(data: unknown) {
      if (is(data)) return Result.ok(data);
      const found = (data as { _tag?: unknown } | null | undefined)?._tag;
      const tag = typeof found === "string" ? found : undefined;
      const Class = variants.find(({ _tag }) => _tag === tag);
      if (!Class) {
        return UnknownVariant.fail({
          message: tag === undefined ? "The data has no _tag" : `There is no variant ${tag}`,
          tag,
        });
      }
      return Result.try(
        () => new Class(data),
        (cause) => UnknownVariant.make({ message: `The data is not a ${tag}`, tag, cause }),
      );
    },
  };
}

export namespace TaggedUnion {
  /** The type of its values: `type Tier = TaggedUnion.Infer<typeof Tier>`. */
  export type Infer<Union extends { readonly variants: readonly VariantClass[] }> = InstanceType<
    Union["variants"][number]
  >;

  /**
   * The plain data of its values, for a method that is called over RPC. It takes `{ ...tier }`, and not `tier`:
   * RPC refuses an instance of a class, and with this type that does not compile.
   */
  export type Data<Union extends { readonly variants: readonly VariantClass[] }> = DataOf<
    Union["variants"][number]
  >;
}

type DataOf<Class> = Class extends { readonly _tag: infer Tag; new (...args: infer Args): unknown }
  ? { readonly _tag: Tag; readonly match?: never } & (Args extends []
      ? unknown
      : Readonly<NonNullable<Args[0]>>)
  : never;
