import { drizzle } from "drizzle-orm/d1";
import { HttpMailer } from "./mailer.ts";
import { Orders } from "./orders.ts";
import type { Order } from "./schema.ts";

export async function place(order: Order, env: { DB: D1Database; MAIL_URL: string }) {
  const orders = Orders.make({
    db: drizzle(env.DB),
    mailer: HttpMailer.make({ url: env.MAIL_URL }),
  });

  return (await orders.place(order)).match({
    Ok: (order) => `Placed ${order.id}`,
    AlreadyPlaced: (e) => `${e.id} was already placed`,
    MailError: () => "The receipt was not sent, try again",
    DbError: () => "The database did not answer, try again",
  });
}
