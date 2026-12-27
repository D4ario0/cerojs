import { describe, expect, expectTypeOf, it } from "vite-plus/test";
import * as z from "zod";
import { TaggedClass, type AnyTaggedError } from "cerojs";
import { Json } from "cerojs/encoding";
import { expectError, expectOk } from "cerojs/testing";

class Free extends TaggedClass("Free") {}
class Pro extends TaggedClass("Pro")<{ seats: number }> {
  get priceCents() {
    return this.seats * 1_200;
  }
}
class Enterprise extends TaggedClass("Enterprise")<{ contract: string; seats?: number }> {}
type Tier = Free | Pro | Enterprise;

const describeTier = (tier: Tier) =>
  tier.match({
    Free: () => 0,
    Pro: (pro) => pro.priceCents,
    Enterprise: ({ contract }) => contract,
  });

describe("TaggedClass", () => {
  it("matches each variant with its own fields and methods", () => {
    expect(
      [Free.make(), Pro.make({ seats: 5 }), Enterprise.make({ contract: "C-1" })].map(describeTier),
    ).toEqual([0, 6000, "C-1"]);
    expectTypeOf(describeTier).returns.toEqualTypeOf<string | number>();
  });

  it("does not compile with a missing case, an extra one or the wrong fields", () => {
    const tier = Free.make() as Tier;
    // @ts-expect-error Enterprise is missing
    expect(() => tier.match({ Pro: () => 1 })).toThrow("no case for Free");
    // @ts-expect-error there is no Gold
    tier.match({ Free: () => 1, Pro: () => 1, Enterprise: () => 1, Gold: () => 1 });
    // @ts-expect-error seats is missing
    void (() => Pro.make({}));
    // @ts-expect-error match is taken
    void (() => new (TaggedClass("Bad"))<{ match: string }>({ match: "" }));
    expectTypeOf<Pro>().not.toExtend<AnyTaggedError>();
  });

  it("narrows by _tag and with is", () => {
    const tier = Pro.make({ seats: 2 }) as Tier;
    if (tier._tag === "Pro") expectTypeOf(tier).toEqualTypeOf<Pro>();
    expect(Pro.is(tier)).toBe(true);
    expect(Free.is(tier)).toBe(false);
    expect(Pro.is({ _tag: "Pro", seats: 2 })).toBe(false);
    expect(Pro._tag).toBe("Pro");
  });

  it("is read-only", () => {
    const pro = Pro.make({ seats: 2 });
    expect(() => {
      // @ts-expect-error read-only
      pro.seats = 3;
    }).toThrow(TypeError);
    expect(() => {
      // @ts-expect-error read-only
      pro._tag = "Free";
    }).toThrow(TypeError);
  });

  it("goes out as plain data and comes back", () => {
    const pro = Pro.make({ seats: 5 });
    expect({ ...pro }).toStrictEqual({ _tag: "Pro", seats: 5 });
    expect(JSON.stringify(pro)).toBe('{"_tag":"Pro","seats":5}');
    expect(structuredClone(pro)).toStrictEqual({ _tag: "Pro", seats: 5 });
    const back = Pro.make(structuredClone({ ...pro }));
    expect(back).toStrictEqual(pro);
    expect(back.priceCents).toBe(6000);
    expect(() => Enterprise.make({ ...pro } as never)).toThrow(
      'Enterprise.make got the data of "Pro"',
    );
  });

  it("is read from text with a schema", () => {
    const Tier = z.discriminatedUnion("_tag", [
      z.object({ _tag: z.literal("Free") }).transform(() => Free.make()),
      z.object({ _tag: z.literal("Pro"), seats: z.number() }).transform((data) => Pro.make(data)),
      z
        .object({ _tag: z.literal("Enterprise"), contract: z.string() })
        .transform((data) => Enterprise.make(data)),
    ]);
    const tier = expectOk(Json.decode(Tier, '{"_tag":"Pro","seats":3}'));
    expectTypeOf(tier).toEqualTypeOf<Tier>();
    expect(describeTier(tier)).toBe(3600);
    expectError(Json.decode(Tier, '{"_tag":"Gold"}'), "SchemaError");
  });
});
