import { expectOk } from "cerojs/testing";
import { expect, it } from "vite-plus/test";
import { badge, Plan } from "./app.ts";
import { label, Payment } from "./payments.ts";
import { Enterprise, Free, invoice, invoiceOf, Pro } from "./plan.ts";
import { canInvite, priceCents } from "./trick.ts";

it("counts the plans by hand", () => {
  const enterprise = { _tag: "Enterprise", seats: 200, contractCents: 90_000 } as const;
  expect(canInvite({ _tag: "Free" }, 1)).toBe(false);
  expect(canInvite({ _tag: "Pro", seats: 5 }, 4)).toBe(true);
  expect(canInvite(enterprise, 150)).toBe(true);
  expect(priceCents({ _tag: "Free" })).toBe(0);
  expect(priceCents({ _tag: "Pro", seats: 5 })).toBe(6000);
  expect(priceCents(enterprise)).toBe(90_000);
});

it("reads a plan back with its getters", () => {
  expect(invoice(Free.make())).toBe("Nothing to pay");
  expect(invoiceOf({ ...Pro.make({ seats: 5 }) })).toBe("5 seats, 6000 cents");
  expect(invoiceOf(Enterprise.make({ seats: 200, contractCents: 90_000 }))).toBe(
    "By contract, 90000 cents",
  );
  expect(invoiceOf({ _tag: "Gold" })).toBe("There is no variant Gold");
});

it("makes payments and reads them back from JSON", () => {
  const payments = [Payment.Cash(), Payment.Card("4417"), Payment.Transfer({ bank: "BHD" })];
  expect(payments.map(label)).toEqual(["Cash", "Card 4417", "BHD"]);
  for (const payment of payments)
    expect(expectOk(Payment.from(JSON.parse(JSON.stringify(payment))))).toStrictEqual(payment);
});

it("makes an enum from the plain objects of an app", () => {
  // @ts-expect-error Pro is missing
  void ((plan: Plan) => plan.match({ Free: () => 1 }));
  const row = { expiresAt: 1, seats: 99, match: "x" }; // more columns than its type says
  const pro = Plan.Pro(row);
  expect({ ...pro }).toStrictEqual({ _tag: "Pro", seats: 5, support: "email", expiresAt: 1 });
  expect(badge(pro)).toBe("Pro, 5 seats, support by email");
  expect(expectOk(Plan.from({ ...pro }).map(badge))).toBe(badge(pro));
});
