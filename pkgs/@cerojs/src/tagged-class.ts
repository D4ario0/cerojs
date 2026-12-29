import { dispatch, type Handlers, type Output, type Tagged } from "./_internal/match.ts";
import { defineFields, type Args } from "./_internal/fields.ts";

/** What every {@link TaggedClass} makes: a tag, `match` and read-only fields. */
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
   * Run the case of this variant. A missing case does not compile, and neither does one for a variant that
   * cannot be here.
   */
  match<This extends Tagged, C extends Handlers<This>>(
    this: This,
    cases: C & NoOthers<C, This>,
  ): Output<C> {
    return dispatch(this._tag, this, cases) as Output<C>;
  }

  /**
   * Create one, without `new`. It takes back the plain data of `{ ...value }`, with its `_tag`. That of another class is a
   * `TypeError`, as a constructor has no `Result` to give.
   */
  static make<T extends TaggedValue, A extends unknown[]>(
    this: new (...args: A) => T,
    ...args: A
  ): T {
    return new this(...args);
  }

  /** Whether a value was made by this class. Plain data with the same `_tag` was not. */
  static is<T extends TaggedValue>(
    this: abstract new (...args: never[]) => T,
    value: unknown,
  ): value is T {
    return value instanceof this;
  }
}

type NoOthers<C, E extends Tagged> = { [K in Exclude<keyof C, E["_tag"]>]: never };

/** What {@link TaggedClass} returns, to extend with the fields of the variant. */
export interface TaggedClassConstructor<Tag extends string> {
  readonly _tag: Tag;
  new <P extends object & { [K in keyof P]: K extends "_tag" | "match" ? never : unknown } = {}>(
    ...args: Args<P>
  ): TaggedValue<Tag> & Readonly<P>;
  make: typeof TaggedValue.make;
  is: typeof TaggedValue.is;
}

/**
 * A class for one variant of a value that is one of several: a plan, a ticket, a payment method. A union of
 * them has a `match` that needs a case for each, so adding a variant shows every place that must handle it.
 * For failures use `TaggedError`, which is an `Error` and works with `Result`.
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
 * Storage, JSON and RPC carry data, not classes. Send `{ ...tier }`, and make it again on the other side:
 * `Pro.make(data)`.
 */
export function TaggedClass<Tag extends string>(tag: Tag): TaggedClassConstructor<Tag> {
  return class extends TaggedValue<Tag> {
    static readonly _tag = tag;

    constructor(props?: object) {
      super(tag, props);
    }
  } as TaggedClassConstructor<Tag>;
}
