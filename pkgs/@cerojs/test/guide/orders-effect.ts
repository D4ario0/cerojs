import { Context, Data, Effect, Layer } from "effect";
import { eq } from "drizzle-orm";
import type { DrizzleD1Database } from "drizzle-orm/d1";
import { orders, type Order } from "./schema.ts";

class AlreadyPlaced extends Data.TaggedError("AlreadyPlaced")<{ id: string }> {}
class DbError extends Data.TaggedError("DbError")<{ cause: unknown }> {}
class MailError extends Data.TaggedError("MailError")<{ cause: unknown }> {}

const query = <T>(run: () => Promise<T>) =>
  Effect.tryPromise({ try: run, catch: (cause) => new DbError({ cause }) });

interface MailerShape {
  sendReceipt(order: Order): Effect.Effect<void, MailError>;
}

export class Db extends Context.Service<Db, DrizzleD1Database>()("Db") {}
export class Mailer extends Context.Service<Mailer, MailerShape>()("Mailer") {}

export class Orders extends Context.Service<Orders>()("Orders", {
  make: Effect.gen(function* () {
    const db = yield* Db;
    const mailer = yield* Mailer;
    return {
      place: Effect.fn("Orders.place")(function* (order: Order) {
        const placed = yield* query(() =>
          db.select().from(orders).where(eq(orders.id, order.id)).get(),
        );
        if (placed) return yield* new AlreadyPlaced({ id: order.id });

        yield* mailer.sendReceipt(order);
        yield* query(() => db.insert(orders).values(order).onConflictDoNothing());
        return order;
      }),
    };
  }),
}) {
  static readonly layer = Layer.effect(this, this.make);
}

export const placeOrder = (order: Order, db: DrizzleD1Database, mailer: MailerShape) => {
  const program = Effect.gen(function* () {
    const service = yield* Orders;
    return yield* service.place(order);
  });
  const clients = Layer.mergeAll(Layer.succeed(Db, db), Layer.succeed(Mailer, mailer));

  return Effect.runPromise(program.pipe(Effect.provide(Orders.layer.pipe(Layer.provide(clients)))));
};
