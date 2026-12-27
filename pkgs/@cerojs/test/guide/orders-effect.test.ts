import { Effect } from "effect";
import { afterAll, expect, it } from "vite-plus/test";
import { placeOrder } from "./orders-effect.ts";
import { orders, type Order } from "./schema.ts";
import { testDb } from "./test-db.ts";

const { db, close } = await testDb();
afterAll(close);

it("does the same with Effect, for the comparison in the guide", async () => {
  const order: Order = { id: "o-1", email: "ada@example.com", cents: 1250 };
  const mailer = { sendReceipt: () => Effect.void };
  expect(await placeOrder(order, db, mailer)).toEqual(order);
  expect(await db.select().from(orders)).toEqual([order]);
  await expect(placeOrder(order, db, mailer)).rejects.toThrow();
});
