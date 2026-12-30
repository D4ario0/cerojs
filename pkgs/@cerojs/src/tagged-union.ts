import { Result } from "./result.ts";
import type { TaggedValue } from "./tagged-class.ts";
import { TaggedError } from "./tagged-error.ts";

/**
 * The data does not match a variant. The data can be missing. It can also come from a variant that you renamed or
 * removed but that is still in storage.
 */
export class UnknownVariant
  extends /* @__PURE__ */ TaggedError("UnknownVariant")<{
    message: string;
    /** The `_tag` of the data, if the data has a string `_tag`. */
    tag: string | undefined;
    /** The value that the constructor of the variant class threw, if it threw. */
    cause?: unknown;
  }> {}

/** A class made with `TaggedClass`. */
export type VariantClass = { readonly _tag: string; new (...args: any[]): TaggedValue };

/** The object that {@link TaggedUnion} returns. */
export interface TaggedUnionOf<Classes extends readonly VariantClass[]> {
  /** The variant classes. You can pass them to `Fsm.define`. */
  readonly variants: Classes;
  /**
   * Make a value from plain data, such as a database row, JSON or an RPC payload. `from` picks the class by the
   * `_tag` of the data, and calls its constructor with the data. An instance of a variant class returns unchanged.
   *
   * `from` does not check the fields: validate untrusted data with a schema first.
   *
   * `from` fails with `UnknownVariant` when:
   *
   * - the data has no `_tag`,
   * - no class has the `_tag`, or
   * - the constructor throws.
   *
   * @example
   * ```ts
   * import { TaggedClass, TaggedUnion } from "cerojs";
   *
   * class Free extends TaggedClass("Free") {}
   * class Pro extends TaggedClass("Pro")<{ seats: number }> {}
   * const Tier = TaggedUnion([Free, Pro]);
   *
   * const stored: unknown = JSON.parse('{"_tag":"Pro","seats":5}');
   * const seats = Tier.from(stored).match({
   *   Ok: tier => tier.match({ Free: () => 1, Pro: pro => pro.seats }),
   *   UnknownVariant: () => 0, // such as a removed plan that is still in storage
   * });
   * ```
   */
  from(data: unknown): Result<InstanceType<Classes[number]>, UnknownVariant>;
  /** Whether a value is an instance of a variant class. Plain data with the same `_tag` is not an instance. */
  is(value: unknown): value is InstanceType<Classes[number]>;
}

type Duplicate<Classes> = Classes extends readonly [
  infer First extends VariantClass,
  ...infer Rest extends readonly VariantClass[],
]
  ? Extract<First["_tag"], Rest[number]["_tag"]> | Duplicate<Rest>
  : never;

/**
 * The tags of the classes that `from` cannot build. `from` passes the data to the constructor, but these classes have
 * a constructor with other parameters.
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
 * The overload for two classes with the same tag, or a class with its own constructor. It exists only for the types.
 * @internal
 */
export function TaggedUnion<const Classes extends readonly VariantClass[]>(
  variants: Classes & ([Broken<Classes>] extends [never] ? never : unknown),
): {
  readonly "These tags are there twice, or their class has its own constructor": Broken<Classes>;
};
/**
 * Group the classes of a value with several variants. A type such as `Free | Pro` does not exist at runtime, so it
 * cannot pick a class for stored data. `TaggedUnion(...).from` picks the class.
 *
 * Pass classes made with `TaggedClass`, which can have methods. When the variants only hold data, use `TaggedEnum`,
 * which creates the classes.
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
 * Each class needs its own tag, and must keep the constructor of `TaggedClass`. `from` passes the whole data object
 * to the constructor. A constructor `(seats: number)` would receive that object as `seats`.
 *
 * When a class breaks one of these rules, the returned type has no `from`, `is` or `variants`. So code that uses
 * them does not compile. To make a value from other arguments, write a static method that calls `make`.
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
  /** The type of the values of a union: `type Tier = TaggedUnion.Infer<typeof Tier>`. */
  export type Infer<Union extends { readonly variants: readonly VariantClass[] }> = InstanceType<
    Union["variants"][number]
  >;

  /**
   * The plain data of the values, for the parameter of an RPC method. Pass `{ ...tier }`, not `tier`. RPC refuses
   * class instances, and with this type, passing `tier` does not compile.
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
