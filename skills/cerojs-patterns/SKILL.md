---
name: cerojs-patterns
description: Patterns for effective cerojs code. Use when you write or review code that imports "cerojs" or "cerojs/*". Covers errors, Result chains, tagged types, services, HTTP handlers and tests.
---

# cerojs patterns

This skill shows how to combine cerojs modules. To find a module or an API page, read the `cerojs` skill. For exact signatures, read the installed `.d.ts` files.

cerojs works with other libraries. Schemas can come from any Standard Schema library, such as Zod or Valibot. Clients, such as a Drizzle database, are dependencies that you pass in.

## Compose results

Use one of two styles. Do not write `if (!result.ok) return result`.

| Case | Style |
| --- | --- |
| Each step needs only the previous value | Chain |
| A step needs two or more earlier values, or has a branch | Generator |

```ts
// Chain
findUser(id)
  .map(normalizeUser) // value, promise, Result or AsyncResult
  .tap((user) => audit(user)) // keeps the user, and a failed audit fails the chain
  .mapError((cause) => LoadError.make({ cause }));

// Generator
const checkout = Result.fn("checkout")(async function* (id: string) {
  const user = yield* findUser(id);
  const cart = yield* findCart(user.cartId);
  return { user, cart };
});
```

- `recover` turns a failure into a success or into another step.
- `flatMap` accepts only a function that returns a result. From a sync `Result`, use `map` for an async step.
- Wrap code that throws: `Result.try(() => call(), (cause) => DbError.make({ cause }))`.
- At the edge, use one `match({ Ok, ...tags })`. TypeScript then requires a case for each error. `Unknown` removes this check.

## Define errors

Make one class for each failure. Put in the data that the caller needs. Do not put secrets in an error.

```ts
import { TaggedError } from "cerojs";

export class DbError extends TaggedError("DbError")<{ cause: unknown }> {}
export class UnknownProduct extends TaggedError("UnknownProduct")<{ sku: string }> {}
export class CustomerSuspended extends TaggedError("CustomerSuspended")<{ id: string }> {}
export class CreditExceeded extends TaggedError("CreditExceeded")<{ limitCents: number }> {}
export class OutOfStock extends TaggedError("OutOfStock")<{ sku: string }> {}
```

A plain function must return a `Result`, so `return OutOfStock.fail({ sku })` replaces `return Result.error(new OutOfStock({ sku }))`. A generator needs no wrapper, because `return yield* OutOfStock.make({ sku })` gives the error to the runner and stops the function there.

## Define tagged values

| Need | Use |
| --- | --- |
| Variants with fields only | `TaggedEnum` |
| Variants with getters or methods | `TaggedClass` for each, joined with `TaggedUnion` |

```ts
import { TaggedClass, TaggedEnum, TaggedUnion } from "cerojs";

// Variants with fields only
export const Payment = TaggedEnum({
  Cash: () => ({}),
  Card: (last4: string) => ({ last4 }),
});
export type Payment = TaggedEnum.Infer<typeof Payment>;

// Variants with getters or methods
export class Free extends TaggedClass("Free") {}
export class Pro extends TaggedClass("Pro")<{ seats: number }> {
  get priceCents() {
    return this.seats * 1_200;
  }
}
export const Plan = TaggedUnion([Free, Pro]);
export type Plan = TaggedUnion.Infer<typeof Plan>;

export const price = (row: unknown) =>
  Plan.from(row) // data from storage, JSON or RPC
    .map((plan) => plan.match({ Free: () => 0, Pro: (pro) => pro.priceCents }));

export const card = Payment.Card("4417");
```

`from` returns a `Result`. Over RPC, send `{ ...value }`, not the instance and not a `Result`. For a result, use `Result.serialize`.

## Write a service

Extend `Service` with the dependencies. Read them from `this.deps`. Write each method with `this.gen`. Create the service for each request.

Example: a Hono endpoint, a Better Auth session, a Zod body, Drizzle on D1 and a KV cache. `Orders.place` has three invariants. `./schema.ts` holds the Drizzle tables `customers`, `products` and `orders`.

Cache-aside helper (cerojs has no cache module):

```ts
import { Result, TaggedError, type AsyncResult, type Schema } from "cerojs";
import { Json } from "cerojs/encoding";

class CacheMiss extends TaggedError("CacheMiss") {}

/** A cache failure is a miss. It never fails the request. */
export const cacheAside = <S extends Schema.StandardSchemaV1, E>(
  kv: KVNamespace,
  key: string,
  schema: S,
  load: () => AsyncResult<Schema.InferOutput<S>, E>,
) =>
  Result.try(() => kv.get(key))
    .flatMap((text) => (text === null ? CacheMiss.fail() : Json.decode(schema, text)))
    .recover(() =>
      load().tap((value) =>
        Result.try(() => kv.put(key, JSON.stringify(value), { expirationTtl: 60 })).recover(
          () => undefined,
        ),
      ),
    );
```

Service:

```ts
import { Result, Service } from "cerojs";
import { and, eq, gte, sql } from "drizzle-orm";
import type { DrizzleD1Database } from "drizzle-orm/d1";
import * as z from "zod";
import { cacheAside } from "./cache.ts";
import * as E from "./errors.ts";
import { customers, orders, products } from "./schema.ts";

const Price = z.object({ cents: z.int() });
export const NewOrder = z.object({
  id: z.uuid(),
  sku: z.string(),
  quantity: z.int().positive(),
});

const query = <T>(run: () => Promise<T>) => Result.try(run, (cause) => E.DbError.make({ cause }));

export class Orders extends Service<{ db: DrizzleD1Database; kv: KVNamespace }> {
  place(customerId: string, order: z.infer<typeof NewOrder>) {
    return this.gen(async function* () {
      const { db, kv } = this.deps;
      const { sku, quantity } = order;

      const price = yield* cacheAside(kv, `price:${sku}`, Price, () =>
        query(() =>
          db.select({ cents: products.cents }).from(products).where(eq(products.sku, sku)).get(),
        ).flatMap((row) => (row ? Result.ok(row) : E.UnknownProduct.fail({ sku }))),
      );
      // Do not cache data that an invariant depends on.
      const customer = yield* query(() =>
        db.select().from(customers).where(eq(customers.id, customerId)).get(),
      );

      // Invariant 1
      if (!customer || customer.suspended)
        return yield* E.CustomerSuspended.make({ id: customerId });
      // Invariant 2
      if (price.cents * quantity > customer.limitCents)
        return yield* E.CreditExceeded.make({ limitCents: customer.limitCents });
      // Invariant 3: the check and the write are one statement, so two requests cannot both pass.
      const reserved = yield* query(() =>
        db
          .update(products)
          .set({ stock: sql`${products.stock} - ${quantity}` })
          .where(and(eq(products.sku, sku), gte(products.stock, quantity)))
          .returning()
          .get(),
      );
      if (!reserved) return yield* E.OutOfStock.make({ sku });

      // A failure here keeps the stock reserved. Use `db.batch` or a Durable Object if that matters.
      yield* query(() => db.insert(orders).values({ ...order, customerId }));
      return { id: order.id, totalCents: price.cents * quantity };
    });
  }
}
```

Endpoint:

```ts
import { Result, TaggedError } from "cerojs";
import { Json } from "cerojs/encoding";
import { Logger } from "cerojs/logging";
import type { betterAuth } from "better-auth";
import { drizzle } from "drizzle-orm/d1";
import { Hono } from "hono";
import { NewOrder, Orders } from "./orders.ts";

class BodyUnreadable extends TaggedError("BodyUnreadable")<{ cause: unknown }> {}

declare function createAuth(env: Env): ReturnType<typeof betterAuth>;
type Env = { DB: D1Database; KV: KVNamespace };

const log = Logger.make({ fields: { service: "orders" } });
const app = new Hono<{ Bindings: Env; Variables: { customerId: string } }>();

app.use("/orders/*", async (c, next) => {
  const session = await createAuth(c.env).api.getSession({ headers: c.req.raw.headers });
  if (!session) return c.body(null, 401);
  c.set("customerId", session.user.id);
  await next();
});

app.post("/orders/new", async (c) => {
  const service = Orders.make({ db: drizzle(c.env.DB), kv: c.env.KV });

  const placed = await Result.gen(async function* () {
    const text = yield* Result.try(
      () => c.req.text(),
      (cause) => BodyUnreadable.make({ cause }),
    );
    const order = yield* Json.decode(NewOrder, text);
    return yield* service.place(c.var.customerId, order);
  });

  return placed.match({
    Ok: (order) => c.json(order, 201),
    BodyUnreadable: () => c.body(null, 400),
    JsonError: () => c.body(null, 400),
    SchemaError: (e) => c.json({ issues: e.issues }, 422),
    UnknownProduct: (e) => c.json({ sku: e.sku }, 404),
    CustomerSuspended: () => c.body(null, 403),
    CreditExceeded: (e) => c.json({ limitCents: e.limitCents }, 422),
    OutOfStock: (e) => c.json({ sku: e.sku }, 409),
    DbError: (error) => {
      log.error("Order not placed", { error });
      return c.body(null, 503);
    },
  });
});

export default app;
```

## Call an API and store a file

Declare the endpoint one time with `HttpClient`. The schema checks the response. `retry` handles temporary failures of the `GET`. `Xml.document` escapes the text. For JSON output, use `Json.stringify`, which also returns a `Result`.

```ts
import { Result, Service, TaggedError } from "cerojs";
import { Xml } from "cerojs/encoding";
import { HttpClient, type HttpOptions } from "cerojs/http";
import * as v from "valibot";

export class UploadError extends TaggedError("UploadError")<{ cause: unknown }> {}
export class EmptyCatalog extends TaggedError("EmptyCatalog") {}

const Catalog = v.object({
  items: v.array(v.object({ code: v.string(), price: v.number() })),
});

export const supplierClient = (token: string, fetch?: HttpOptions["fetch"]) =>
  HttpClient.make("https://supplier.example.com/v1", {
    auth: { type: "bearer", token },
    fetch,
    timeoutMs: 5_000,
    retry: { times: 2 },
    routes: { catalog: HttpClient.get("/catalog", { output: Catalog }) },
  });

const CatalogXml = Xml.document("catalog", {
  product: Xml.list({ sku: Xml.attribute(), cents: Xml.text() }),
});

/** Only the part of `R2Bucket` that the service uses. */
export interface Bucket {
  put(key: string, value: string): Promise<unknown>;
}

export class CatalogExport extends Service<{
  supplier: ReturnType<typeof supplierClient>;
  bucket: Bucket;
}> {
  run(key: string) {
    return this.gen(async function* () {
      const { supplier, bucket } = this.deps;

      const { items } = yield* supplier.catalog();
      if (items.length === 0) return yield* EmptyCatalog.make();

      const element = yield* CatalogXml.encode({
        product: items.map(({ code, price }) => ({
          sku: code,
          cents: String(Math.round(price * 100)),
        })),
      });
      const xml = yield* element.canonical();

      yield* Result.try(
        () => bucket.put(key, xml),
        (cause) => UploadError.make({ cause }),
      );
      return { key, count: items.length };
    });
  }
}
```

The caller passes the R2 bucket:

```ts
import { CatalogExport, supplierClient } from "./catalog.ts";

type Env = { SUPPLIER_TOKEN: string; BUCKET: R2Bucket };

export async function exportCatalog(env: Env) {
  const service = CatalogExport.make({
    supplier: supplierClient(env.SUPPLIER_TOKEN),
    bucket: env.BUCKET,
  });
  const done = await service.run("catalog.xml");
  return done.match({
    Ok: ({ count }) => new Response(`Exported ${count}`),
    EmptyCatalog: () => new Response("Nothing to export", { status: 409 }),
    Unknown: ({ cause }) => {
      console.error(cause);
      return new Response(null, { status: 502 });
    },
  });
}
```

## Test a service

Pass other dependencies. Do not mock modules. Use `expectOk` and `expectError` from `cerojs/testing`.

- For a client that you describe with an interface (`Bucket`), pass an object.
- For an HTTP client, pass a `fetch` function.
- For a database, use a real local one, such as D1 in Miniflare.

```ts
import { expectError, expectOk } from "cerojs/testing";
import { expect, it } from "vite-plus/test";
import { CatalogExport, supplierClient, type Bucket } from "./catalog.ts";

const answers = (body: unknown) => supplierClient("test", async () => Response.json(body));

it("uploads the catalog as XML", async () => {
  const files = new Map<string, string>();
  const bucket: Bucket = { put: async (key, value) => files.set(key, value) };
  const service = CatalogExport.make({
    supplier: answers({ items: [{ code: "A1", price: 9.5 }] }),
    bucket,
  });
  expect(await expectOk(service.run("c.xml"))).toEqual({ key: "c.xml", count: 1 });
  expect(files.get("c.xml")).toBe('<catalog><product sku="A1"><cents>950</cents></product></catalog>');
});

it("does not upload an empty catalog", async () => {
  const bucket: Bucket = { put: async () => expect.unreachable() };
  const service = CatalogExport.make({ supplier: answers({ items: [] }), bucket });
  await expectError(service.run("c.xml"), "EmptyCatalog");
});
```

## In a UI

`Result` and tagged values work in React, Vue and Svelte. A `Ref` from `cerojs/state` is a Svelte store. React and Vue hooks are in `cerojs/state/ref/react` and `/vue`.
