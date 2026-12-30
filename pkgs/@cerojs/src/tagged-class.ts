import { dispatch, type Handlers, type Output, type Tagged } from "./_internal/match.ts";
import { defineFields, type Args } from "./_internal/fields.ts";

/** The base of every {@link TaggedClass} instance: a `_tag`, a `match` method and read-only fields. */
export class TaggedValue<Tag extends string = string> {
  /** The name of this variant. */
  declare readonly _tag: Tag;

  constructor(tag: Tag, props: object = {}) {
    Object.defineProperty(this, "_tag", { value: tag, enumerable: true });
    const { _tag = tag, ...fields } = props as { _tag?: unknown };
    if (_tag !== tag) throw new TypeError(`${tag}.make got the data of ${JSON.stringify(_tag)}`);
    defineFields(this, fields);
  }

  /**
   * Run the case of this variant, and return the value of the case. A missing case does not compile. A case for a
   * variant outside the union also does not compile. So a new variant makes every `match` without its case fail.
   *
   * `match` has no default case. When most variants behave the same, write a method on each class instead.
   * `match` does not catch exceptions from a case.
   *
   * @example
   * ```ts
   * import { TaggedClass } from "cerojs";
   *
   * class Card extends TaggedClass("Card")<{ last4: string }> {}
   * class Cash extends TaggedClass("Cash") {}
   *
   * const label = (payment: Card | Cash) =>
   *   payment.match({
   *     Card: card => `Card ${card.last4}`,
   *     Cash: () => "Cash",
   *   });
   * ```
   */
  match<This extends Tagged, C extends Handlers<This>>(
    this: This,
    cases: C & NoOthers<C, This>,
  ): Output<C> {
    return dispatch(this._tag, this, cases) as Output<C>;
  }

  /**
   * Create an instance, without `new`. The fields are read-only.
   *
   * `make` also accepts the plain data of `{ ...value }`, with its `_tag`, such as data received over RPC. `make`
   * does not check the fields: validate untrusted data with a schema first. When you do not know the class of the
   * data, use `TaggedUnion`.
   *
   * @throws `TypeError` when the `_tag` of the data names another class. A constructor cannot return a `Result`.
   *
   * @example
   * ```ts
   * import { TaggedClass } from "cerojs";
   *
   * class Card extends TaggedClass("Card")<{ last4: string }> {}
   *
   * const card = Card.make({ last4: "4417" });
   * const data = { ...card }; // { _tag: "Card", last4: "4417" }
   * Card.make(data).match({ Card: copy => copy.last4 });
   * ```
   */
  static make<T extends TaggedValue, A extends unknown[]>(
    this: new (...args: A) => T,
    ...args: A
  ): T {
    return new this(...args);
  }

  /**
   * Whether a value is an instance of this class. Use `is` to test for one variant, and `match` to handle every
   * variant.
   *
   * Plain data with the same `_tag` is not an instance. Pass the data to `make` first.
   */
  static is<T extends TaggedValue>(
    this: abstract new (...args: never[]) => T,
    value: unknown,
  ): value is T {
    return value instanceof this;
  }
}

type NoOthers<C, E extends Tagged> = { [K in Exclude<keyof C, E["_tag"]>]: never };

/** The class that {@link TaggedClass} returns. Extend it with the type of the fields of the variant. */
export interface TaggedClassConstructor<Tag extends string> {
  readonly _tag: Tag;
  new <P extends object & { [K in keyof P]: K extends "_tag" | "match" ? never : unknown } = {}>(
    ...args: Args<P>
  ): TaggedValue<Tag> & Readonly<P>;
  make: typeof TaggedValue.make;
  is: typeof TaggedValue.is;
}

/**
 * Create a class for one variant of a value that has several variants, such as a plan or a payment method. `match`
 * on a union of these classes needs a case for each class. So a new variant makes every incomplete `match` fail to
 * compile. For failures, use `TaggedError`, which is an `Error` and works with `Result`.
 *
 * @example
 * ```ts
 * import { TaggedClass } from "cerojs";
 *
 * class Free extends TaggedClass("Free") {}
 * class Pro extends TaggedClass("Pro")<{ seats: number }> {
 *   get priceCents() {
 *     return this.seats * 1_200;
 *   }
 * }
 * type Tier = Free | Pro;
 *
 * const price = (tier: Tier) => tier.match({
 *   Free: () => 0,
 *   Pro: pro => pro.priceCents,
 * });
 * price(Pro.make({ seats: 5 })); // 6000
 * ```
 *
 * @remarks
 * Storage, JSON and RPC carry data, not class instances. Send `{ ...tier }`. The receiver creates the instance again
 * with `Pro.make(data)`.
 */
export function TaggedClass<Tag extends string>(tag: Tag): TaggedClassConstructor<Tag> {
  return class extends TaggedValue<Tag> {
    static readonly _tag = tag;

    constructor(props?: object) {
      super(tag, props);
    }
  } as TaggedClassConstructor<Tag>;
}
