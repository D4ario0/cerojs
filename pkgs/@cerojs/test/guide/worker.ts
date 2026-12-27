import { Result } from "cerojs";
import { Json } from "cerojs/encoding";
import { Logger } from "cerojs/logging";
import { Webhook } from "cerojs/webhook";
import { drizzle } from "drizzle-orm/d1";
import * as z from "zod";
import { HttpMailer } from "./mailer.ts";
import { Orders } from "./orders.ts";

const Order = z.object({
  id: z.string(),
  email: z.email(),
  cents: z.int().positive(),
});

interface Env {
  DB: D1Database;
  MAIL_URL: string;
  WEBHOOK_SECRET: string;
}

const log = Logger.make({ fields: { service: "orders" }, redact: ["email", /secret/i] });

/** The shop sends the webhook again when it gets a 503. */
function tryAgain(error: Error) {
  log.error("Order not placed", { error });
  return new Response(null, { status: 503 });
}

export default {
  async fetch(request: Request, env: Env): Promise<Response> {
    const { pathname } = new URL(request.url);

    if (request.method === "POST" && pathname === "/webhooks/orders") {
      const orders = Orders.make({
        db: drizzle(env.DB),
        mailer: HttpMailer.make({ url: env.MAIL_URL }),
      });

      const placed = await Result.gen(async function* () {
        const { body } = yield* Webhook.verify(
          await request.text(),
          request.headers,
          env.WEBHOOK_SECRET,
        );
        const order = yield* Json.decode(Order, body);
        return yield* orders.place(order);
      });

      return placed.match({
        Ok: (order) => {
          log.info("Order placed", { order });
          return Response.json({ id: order.id }, { status: 201 });
        },
        AlreadyPlaced: () => new Response(null, { status: 200 }), // The shop sent it twice
        WebhookInvalid: (e) => new Response(e.message, { status: 401 }),
        JsonError: () => new Response("Not JSON", { status: 400 }),
        SchemaError: (e) => Response.json(e.issues, { status: 422 }),
        DbError: tryAgain,
        MailError: tryAgain,
        InvalidKey: tryAgain, // WEBHOOK_SECRET is not a valid secret
        CryptoError: tryAgain,
      });
    }

    return new Response("Not found", { status: 404 });
  },
};
