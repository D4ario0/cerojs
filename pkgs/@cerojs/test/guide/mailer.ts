import { Service } from "cerojs";
import { Http } from "cerojs/http";
import { Idempotent } from "cerojs/utils";
import { MailError, type Mailer } from "./orders.ts";
import type { Order } from "./schema.ts";

export class HttpMailer extends Service<{ url: string }> implements Mailer {
  sendReceipt(order: Order) {
    return this.gen(async function* () {
      const key = yield* Idempotent.key({ operation: "receipt", order: order.id });

      yield* Http.post(this.deps.url, {
        json: { to: order.email, order: order.id, cents: order.cents },
        headers: { "idempotency-key": key },
        timeoutMs: 5_000,
        retry: { times: 3 },
      });
    }).mapError((cause) => MailError.make({ cause }));
  }
}
