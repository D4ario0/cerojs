import { Result } from "cerojs";
import { expectError, expectOk } from "cerojs/testing";
import { afterAll, beforeEach, expect, it } from "vite-plus/test";
import { MailError, Orders, type Mailer } from "./orders.ts";
import { orders, type Order } from "./schema.ts";
import { testDb } from "./test-db.ts";

const { db, close } = await testDb();
afterAll(close);
beforeEach(() => db.delete(orders));

const order: Order = { id: "o-1", email: "ada@example.com", cents: 1250 };
const sends: Mailer = { sendReceipt: () => Result.fromAsync(async () => Result.ok()) };
const fails: Mailer = {
  sendReceipt: () => Result.fromAsync(async () => MailError.fail({ cause: "offline" })),
};

it("places an order once", async () => {
  const service = Orders.make({ db, mailer: sends });
  expect(await expectOk(service.place(order))).toEqual(order);
  const error = await expectError(service.place(order), "AlreadyPlaced");
  expect(error.id).toBe("o-1");
});

it("does not save an order without its receipt", async () => {
  const service = Orders.make({ db, mailer: fails });
  await expectError(service.place(order), "MailError");
  expect(await db.select().from(orders)).toEqual([]);
});
