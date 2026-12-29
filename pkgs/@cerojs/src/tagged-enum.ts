import { TaggedClass, type TaggedValue } from "./tagged-class.ts";
import { TaggedUnion, type TaggedUnionOf } from "./tagged-union.ts";

type Definition = Record<
  string,
  (...args: any[]) => object & { readonly _tag?: never; readonly match?: never }
> & { readonly [Name in keyof TaggedUnionOf<[]>]?: never };

type Fields<Make> = Make extends (...args: any[]) => infer Fields ? Fields : never;

/** What {@link TaggedEnum} returns: a function for each variant, and what a `TaggedUnion` has. */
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
 * A value that is one of several, without writing a class for each. Every variant is a function that returns its
 * fields, and you call it to make one. The values are those of a `TaggedClass`: read-only, with a `match` that does
 * not compile when a case is missing.
 *
 * It also fits inside a library, whose users write a configuration and get back typed variants. When a variant needs
 * a method or a getter, write the classes and join them with `TaggedUnion`. What you stored stays valid.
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
 * @example In a library, where the variants are those of its user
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
 * `from` takes the fields as they are in the data, and does not call your function.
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
  /** The type of its values: `type Payment = TaggedEnum.Infer<typeof Payment>`. */
  export type Infer<Enum extends { readonly variants: TaggedUnionOf<any>["variants"] }> =
    TaggedUnion.Infer<Enum>;

  /** The plain data of its values, for a method that is called over RPC. It takes `{ ...payment }`, not `payment`. */
  export type Data<Enum extends { readonly variants: TaggedUnionOf<any>["variants"] }> =
    TaggedUnion.Data<Enum>;

  /** One of the variants, with the fields its function returns. */
  export type Variant<Variants, Tag extends keyof Variants & string> = Variants[Tag] extends (
    ...args: any[]
  ) => infer Fields
    ? TaggedValue<Tag> & Readonly<Fields>
    : never;
}
