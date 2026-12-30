import { TaggedClass, type TaggedValue } from "./tagged-class.ts";
import { TaggedUnion, type TaggedUnionOf } from "./tagged-union.ts";

type Definition = Record<
  string,
  (...args: any[]) => object & { readonly _tag?: never; readonly match?: never }
> & { readonly [Name in keyof TaggedUnionOf<[]>]?: never };

type Fields<Make> = Make extends (...args: any[]) => infer Fields ? Fields : never;

/** The type that {@link TaggedEnum} returns: a function for each variant, plus `variants`, `from` and `is`. */
export type TaggedEnumOf<Variants> = {
  readonly [Tag in keyof Variants & string]: Variants[Tag] extends (...args: infer Args) => object
    ? (...args: Args) => TaggedEnum.Variant<Variants, Tag>
    : never;
} & TaggedUnionOf<
  readonly {
    [Tag in keyof Variants & string]: {
      readonly _tag: Tag;
      new (fields: Fields<Variants[Tag]>): TaggedEnum.Variant<Variants, Tag>;
    };
  }[keyof Variants & string][]
>;

/**
 * Define a value with several variants, without a class for each variant. You define each variant as a function that
 * returns the fields. Call the function on the `TaggedEnum` to make a value. The values behave like `TaggedClass`
 * instances: fields are read-only, and `match` does not compile when a case is missing.
 *
 * A library can also build a `TaggedEnum` from the configuration of its user, with typed variants. When a variant
 * needs a method or a getter, write classes and join them with `TaggedUnion`. Stored data stays valid after this
 * change.
 *
 * @example
 * ```ts
 * import { TaggedEnum } from "cerojs";
 *
 * const Payment = TaggedEnum({
 *   Cash: () => ({}),
 *   Card: (last4: string) => ({ last4 }),
 *   Transfer: (fields: { bank: string; reference?: string }) => fields,
 * });
 * type Payment = TaggedEnum.Infer<typeof Payment>;
 *
 * const label = (payment: Payment) => payment.match({
 *   Cash: () => "Cash",
 *   Card: card => `Card ${card.last4}`,
 *   Transfer: transfer => transfer.bank,
 * });
 * label(Payment.Card("4417")); // "Card 4417"
 *
 * Payment.from({ _tag: "Card", last4: "4417" }).map(label); // from storage or JSON
 * ```
 *
 * @example In a library, where the user of the library defines the variants
 * ```ts
 * import { TaggedEnum } from "cerojs";
 *
 * type Row = { expiresAt: number };
 *
 * function plans<const Tiers extends Record<string, { seats: number }>>(tiers: Tiers) {
 *   const variants = Object.fromEntries(
 *     Object.entries(tiers).map(([tag, tier]) => [
 *       tag,
 *       (row: Row) => ({ ...tier, expiresAt: row.expiresAt }),
 *     ]),
 *   );
 *   return TaggedEnum(variants as { [Tag in keyof Tiers]: (row: Row) => Tiers[Tag] & Row });
 * }
 *
 * const Plan = plans({ Free: { seats: 1 }, Pro: { seats: 5 } });
 * type Plan = TaggedEnum.Infer<typeof Plan>; // its `match` takes Free and Pro
 * ```
 *
 * @remarks
 * `from` takes the fields directly from the data, and does not call the variant function.
 *
 * No variant can be called `from`, `is` or `variants`, and no field `_tag` or `match`.
 */
export function TaggedEnum<const Variants extends Definition>(
  variants: Variants,
): TaggedEnumOf<Variants> {
  const entries = Object.entries<(...args: unknown[]) => object>(variants).map(([tag, fields]) => {
    const Class = class extends TaggedClass(tag)<Record<string, unknown>> {};
    Object.defineProperty(Class, "name", { value: tag });
    return { tag, Class, make: (...args: unknown[]) => Class.make({ ...fields(...args) }) };
  });
  return {
    ...Object.fromEntries(entries.map(({ tag, make }) => [tag, make])),
    ...TaggedUnion(entries.map(({ Class }) => Class)),
  } as never;
}

export namespace TaggedEnum {
  /** The type of the values of an enum: `type Payment = TaggedEnum.Infer<typeof Payment>`. */
  export type Infer<Enum extends { readonly variants: TaggedUnionOf<any>["variants"] }> =
    TaggedUnion.Infer<Enum>;

  /** The plain data of the values, for the parameter of an RPC method. Pass `{ ...payment }`, not `payment`. */
  export type Data<Enum extends { readonly variants: TaggedUnionOf<any>["variants"] }> =
    TaggedUnion.Data<Enum>;

  /** One variant, with the fields that the variant function returns. */
  export type Variant<Variants, Tag extends keyof Variants & string> = Variants[Tag] extends (
    ...args: any[]
  ) => infer Fields
    ? TaggedValue<Tag> & Readonly<Fields>
    : never;
}
