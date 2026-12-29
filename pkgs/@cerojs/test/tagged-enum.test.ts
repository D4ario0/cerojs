import { describe, expect, expectTypeOf, it } from "vite-plus/test";
import { TaggedEnum, type Result, type UnknownVariant } from "cerojs";
import { Fsm } from "cerojs/state";
import { expectError, expectOk } from "cerojs/testing";

const Payment = TaggedEnum({
  Cash: () => ({}),
  Card: (last4: string) => ({ last4 }),
  Transfer: (fields: { bank: string; reference?: string }) => fields,
});
type Payment = TaggedEnum.Infer<typeof Payment>;

const label = (payment: Payment) =>
  payment.match({
    Cash: () => "Cash",
    Card: (card) => `Card ${card.last4}`,
    Transfer: (transfer) => transfer.bank,
  });

describe("TaggedEnum", () => {
  it("makes each variant with its function", () => {
    const all = [Payment.Cash(), Payment.Card("4417"), Payment.Transfer({ bank: "BHD" })];
    expect(all.map(label)).toEqual(["Cash", "Card 4417", "BHD"]);
    expect({ ...Payment.Card("4417") }).toStrictEqual({ _tag: "Card", last4: "4417" });
    expect(Payment.Card("4417").constructor.name).toBe("Card");
    expectTypeOf(Payment.Card).parameters.toEqualTypeOf<[last4: string]>();
  });

  it("narrows by _tag and is read-only", () => {
    const payment = Payment.Card("4417") as Payment;
    expectTypeOf(payment._tag).toEqualTypeOf<"Cash" | "Card" | "Transfer">();
    if (payment._tag === "Card") expectTypeOf(payment.last4).toEqualTypeOf<string>();
    expect(() => {
      // @ts-expect-error read-only
      Payment.Card("4417").last4 = "1";
    }).toThrow(TypeError);
  });

  it("does not compile with a missing case, an extra one or the wrong fields", () => {
    const cash = Payment.Cash() as Payment;
    // @ts-expect-error Cash and Transfer are missing
    expect(() => cash.match({ Card: () => 1 })).toThrow("no case for Cash");
    // @ts-expect-error there is no Crypto
    cash.match({ Cash: () => 1, Card: () => 1, Transfer: () => 1, Crypto: () => 1 });
    // @ts-expect-error last4 is text
    void (() => Payment.Card(4417));
  });

  it("does not compile with a name that is taken", () => {
    // @ts-expect-error from is taken
    TaggedEnum({ from: () => ({}) });
    // @ts-expect-error is is taken
    TaggedEnum({ is: () => ({}) });
    // @ts-expect-error variants is taken
    TaggedEnum({ variants: () => ({}) });
    // @ts-expect-error match is taken
    TaggedEnum({ Bad: () => ({ match: 1 }) });
    // @ts-expect-error _tag is taken
    TaggedEnum({ Bad: () => ({ _tag: "Other" }) });
  });

  it("makes a value again from its data", () => {
    const result = Payment.from(JSON.parse(JSON.stringify(Payment.Card("4417"))));
    expectTypeOf(result).toEqualTypeOf<Result<Payment, UnknownVariant>>();
    expect(expectOk(result)).toStrictEqual(Payment.Card("4417"));
    expect(expectOk(result.map(label))).toBe("Card 4417");
    expect(expectError(Payment.from({ _tag: "Gold" }), "UnknownVariant").tag).toBe("Gold");
  });

  it("has a type for its plain data", () => {
    const send = (data: TaggedEnum.Data<typeof Payment>) => data._tag;
    const payment = Payment.Card("4417") as Payment;
    expect([send({ ...payment }), send({ _tag: "Cash" })]).toEqual(["Card", "Cash"]);
    send({ _tag: "Transfer", bank: "BHD" });
    // @ts-expect-error an instance does not go over RPC
    send(payment);
    // @ts-expect-error neither does one without fields
    send(Payment.Cash());
    // @ts-expect-error last4 is missing
    send({ _tag: "Card" });
  });

  it("knows its own values", () => {
    const Other = TaggedEnum({ Cash: () => ({}) });
    expect(Payment.is(Payment.Cash())).toBe(true);
    expect(Payment.is(Other.Cash())).toBe(false);
    expect(Payment.is({ _tag: "Cash" })).toBe(false);
  });

  it("takes the variants of whoever calls a library", () => {
    type Row = { expiresAt: number };
    const plans = <const Tiers extends Record<string, { limits: object }>>(tiers: Tiers) => {
      const variants = Object.fromEntries(
        Object.entries(tiers).map(([tag, tier]) => [
          tag,
          (row: Row) => ({ ...tier, expiresAt: row.expiresAt }),
        ]),
      );
      return TaggedEnum(variants as { [Tag in keyof Tiers]: (row: Row) => Tiers[Tag] & Row });
    };
    const Plan = plans({ Free: { limits: {} }, Pro: { limits: { seats: 5 } } });
    type Plan = TaggedEnum.Infer<typeof Plan>;
    const seats = (plan: Plan) =>
      plan.match({ Free: () => 1, Pro: (pro) => pro.limits.seats * pro.expiresAt });
    // @ts-expect-error Pro is missing
    void ((plan: Plan) => plan.match({ Free: () => 1 }));
    expect(seats(Plan.Pro({ expiresAt: 2 }))).toBe(10);
  });

  it("gives its classes to an Fsm", () => {
    const Door = TaggedEnum({ Open: () => ({}), Closed: (by: string) => ({ by }) });
    const machine = Fsm.define(Door.variants, {
      Open: { close: (_, by: string) => Door.Closed(by) },
    });
    const next = expectOk(machine.next(Door.Open(), "close", "Ada"));
    expect(next.match({ Open: () => "", Closed: ({ by }) => by })).toBe("Ada");
  });
});
