import { Result, Service, TaggedError, type AsyncResult } from "cerojs";
import { eq } from "drizzle-orm";
import type { DrizzleD1Database } from "drizzle-orm/d1";
import { orders, type Order } from "./schema.ts";

export class AlreadyPlaced extends TaggedError("AlreadyPlaced")<{ id: string }> {}
export class DbError extends TaggedError("DbError")<{ cause: unknown }> {}
export class MailError extends TaggedError("MailError")<{ cause: unknown }> {}

export interface Mailer {
  sendReceipt(order: Order): AsyncResult<void, MailError>;
}

const query = <T>(run: () => Promise<T>) => Result.try(run, (cause) => DbError.make({ cause }));

export class Orders extends Service<{ db: DrizzleD1Database; mailer: Mailer }> {
  place(order: Order) {
    return this.gen(async function* () {
      const { db, mailer } = this.deps;

      const placed = yield* query(() =>
        db.select().from(orders).where(eq(orders.id, order.id)).get(),
      );
      if (placed) return yield* AlreadyPlaced.make({ id: order.id });

      yield* mailer.sendReceipt(order);
      yield* query(() => db.insert(orders).values(order).onConflictDoNothing());
      return order;
    });
  } // AsyncResult<Order, DbError | AlreadyPlaced | MailError>
}
