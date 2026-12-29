import { describe, expect, expectTypeOf, it } from "vite-plus/test";
import { TaggedClass, TaggedUnion, type Result, type UnknownVariant } from "cerojs";
import { Fsm } from "cerojs/state";
import { expectError, expectOk } from "cerojs/testing";

class Free extends TaggedClass("Free") {}
class Pro extends TaggedClass("Pro")<{ seats: number }> {
  get priceCents() {
    return this.seats * 1_200;
  }
}
const Tier = TaggedUnion([Free, Pro]);
type Tier = TaggedUnion.Infer<typeof Tier>;

const price = (tier: Tier) => tier.match({ Free: () => 0, Pro: (pro) => pro.priceCents });

describe("TaggedUnion", () => {
  it("has the type of its classes", () => {
    expectTypeOf<Tier>().toEqualTypeOf<Free | Pro>();
    expect(Tier.variants).toEqual([Free, Pro]);
    // @ts-expect-error Pro is missing
    void ((tier: Tier) => tier.match({ Free: () => 0 }));
  });

  it("makes a value again from its data, with its methods", () => {
    const result = Tier.from(JSON.parse(JSON.stringify(Pro.make({ seats: 5 }))));
    expectTypeOf(result).toEqualTypeOf<Result<Free | Pro, UnknownVariant>>();
    expect(expectOk(result)).toStrictEqual(Pro.make({ seats: 5 }));
    expect(expectOk(result.map(price))).toBe(6000);
  });

  it("gives back a value as it is", () => {
    const pro = Pro.make({ seats: 5 });
    expect(expectOk(Tier.from(pro))).toBe(pro);
  });

  it.each([
    [undefined, undefined],
    [null, undefined],
    ["Pro", undefined],
    [{}, undefined],
    [{ _tag: 1 }, undefined],
    [{ _tag: "Gold" }, "Gold"],
    [{ _tag: "toString" }, "toString"],
  ])("fails for %j", (data, tag) => {
    expect(expectError(Tier.from(data), "UnknownVariant").tag).toBe(tag);
  });

  it("fails when the class refuses the data", () => {
    const error = expectError(Tier.from({ _tag: "Pro", match: 1 }), "UnknownVariant");
    expect(error).toMatchObject({ tag: "Pro", cause: expect.any(TypeError) });
  });

  it("knows its own values", () => {
    const value: unknown = Pro.make({ seats: 5 });
    expect(Tier.is(value)).toBe(true);
    if (Tier.is(value)) expectTypeOf(value).toEqualTypeOf<Free | Pro>();
    expect(Tier.is({ _tag: "Pro", seats: 5 })).toBe(false);
    expect(Tier.is(null)).toBe(false);
  });

  it("has a type for its plain data", () => {
    class Trial extends TaggedClass("Trial")<{ days?: number }> {}
    const Tier = TaggedUnion([Free, Pro, Trial]);
    const send = (data: TaggedUnion.Data<typeof Tier>) => data._tag;
    const tier = Pro.make({ seats: 5 }) as TaggedUnion.Infer<typeof Tier>;
    expect([send({ ...tier }), send({ _tag: "Free" }), send({ _tag: "Trial" })]).toEqual([
      "Pro",
      "Free",
      "Trial",
    ]);
    send({ _tag: "Trial", days: 3 });
    // @ts-expect-error an instance does not go over RPC
    send(tier);
    // @ts-expect-error neither does one of a class without fields
    send(Free.make());
    // @ts-expect-error seats is missing
    send({ _tag: "Pro" });
    // @ts-expect-error there is no Gold
    send({ _tag: "Gold" });
  });

  it("cannot be used with a tag that is there twice", () => {
    class Other extends TaggedClass("Pro")<{ other: string }> {}
    const twice = TaggedUnion([Free, Pro, Other]);
    // @ts-expect-error Pro is there twice
    expect(expectOk(twice.from({ _tag: "Pro" }))).toBeInstanceOf(Pro);
  });

  it("cannot be used with a class whose constructor does not take the data", () => {
    class Own extends TaggedClass("Own")<{ seats: number }> {
      constructor(seats: number) {
        super({ seats });
      }
    }
    // @ts-expect-error its constructor takes a number
    void (() => TaggedUnion([Free, Own]).from({}));
    // @ts-expect-error its constructor takes a number
    void (() => Fsm.define([Free, Own], {}));
  });

  it("takes a class with fields in its body, or a constructor that takes the data", () => {
    class Team extends TaggedClass("Team")<{ seats: number }> {
      readonly projects = 100;
      static of(seats: number) {
        return Team.make({ seats });
      }
    }
    class Logged extends TaggedClass("Logged")<{ seats: number }> {
      constructor(fields: { seats: number }) {
        super(fields);
      }
    }
    const Tier = TaggedUnion([Team, Logged]);
    expect(expectOk(Tier.from({ ...Team.of(5) }))).toMatchObject({ seats: 5, projects: 100 });
    // What the class says today wins over what was stored.
    const old = { _tag: "Team", seats: 5, projects: 50 };
    expect(expectOk(Tier.from(old))).toMatchObject({ seats: 5, projects: 100 });
    expect(expectOk(Tier.from({ _tag: "Logged", seats: 2 }))).toMatchObject({ seats: 2 });
    void Fsm.define([Team, Logged], {});
  });

  it("takes the classes of whoever calls a library", () => {
    const plugin = <const Tiers extends readonly (typeof Free | typeof Pro)[]>(tiers: Tiers) => {
      const Tier = TaggedUnion(tiers);
      return { getTier: (row: unknown) => Tier.from(row) };
    };
    const tier = plugin([Free, Pro]).getTier({ _tag: "Pro", seats: 2 });
    expectTypeOf(tier).toEqualTypeOf<Result<Free | Pro, UnknownVariant>>();
    expect(expectOk(tier.map(price))).toBe(2400);
  });

  it("gives its classes to an Fsm", () => {
    const machine = Fsm.define(Tier.variants, {
      Free: { upgrade: (_, seats: number) => Pro.make({ seats }) },
    });
    expect(price(expectOk(machine.next({ _tag: "Free" }, "upgrade", 3)))).toBe(3600);
  });
});
