import { Miniflare, convertV4MiniflareOptions } from "miniflare";
import { afterAll, expect, it } from "vite-plus/test";
import { bundle } from "../support/bundle.ts";

const worker = `
import { DurableObject, WorkflowEntrypoint } from "cloudflare:workers";
import { Payment, label } from "./guide/payments.ts";
import { Pro } from "./guide/plan.ts";
import { Billing as Guide, currentPlan } from "./guide/billing.ts";
export { Checkout } from "./guide/checkout.ts";

export class Billing extends Guide {
  boot = Math.random();
  started() { return this.boot; }
  crash() { (this.ctx as any).abort("bye"); }
}

export class Whole extends WorkflowEntrypoint {
  run(_: unknown, step: any) {
    return step.do("pay", { retries: { limit: 0, delay: 1 } }, async () => Payment.Card("4417"))
      .then(() => "saved", (e: Error) => e.name);
  }
}
export class Store extends DurableObject {
  whole() { return Payment.Card("4417"); }
  plain() { return { ...Payment.Card("4417") }; }
  async stored() {
    await this.ctx.storage.put("payment", Payment.Card("4417"));
    return Payment.from(await this.ctx.storage.get("payment")).map(label).getOrThrow();
  }
}
const finish = async (instance: any) => {
  for (;;) {
    const { status, output, error } = await instance.status();
    if (status === "complete" || status === "errored") return Response.json(output ?? error);
    await scheduler.wait(20);
  }
};
export default {
  async fetch(request: Request, env: any) {
    const { pathname } = new URL(request.url);
    if (pathname === "/checkout")
      return finish(await env.CHECKOUT.create({ params: { bank: "BHD", clearsIn: "1 second" } }));
    if (pathname === "/whole") return finish(await env.WHOLE.create());
    if (pathname === "/billing") {
      const billing = () => env.BILLING.get(env.BILLING.idFromName("a"));
      const plan = Pro.make({ seats: 5 });
      const empty = await billing().lastInvoice();
      const none = await currentPlan(billing());
      const whole = await billing().charge(plan).then(() => "sent", (e: Error) => e.name);
      const charged = await billing().charge({ ...plan });
      const before = await billing().started();
      await billing().crash().catch(() => {});
      return Response.json({
        empty, whole, charged,
        restarted: before !== (await billing().started()),
        last: await billing().lastInvoice(),
        none: none.ok || none.error._tag,
        current: (await currentPlan(billing())).map((plan) => plan.match({
          Free: () => 0, Pro: (pro) => pro.priceCents, Enterprise: () => 1,
        })).getOrThrow(),
      });
    }
    const stub = env.STORE.get(env.STORE.idFromName("a"));
    return Response.json({
      whole: await stub.whole().then(() => "sent", (e: Error) => e.name),
      plain: Payment.from(await stub.plain()).map(label).getOrThrow(),
      stored: await stub.stored(),
    });
  },
};`;

const mf = new Miniflare(
  convertV4MiniflareOptions({
    modules: true,
    script: new TextDecoder().decode(await bundle(worker)),
    compatibilityDate: "2026-12-01",
    durableObjects: {
      STORE: { className: "Store", useSQLite: true },
      BILLING: { className: "Billing", useSQLite: true },
    },
    workflows: {
      CHECKOUT: { name: "checkout", className: "Checkout" },
      WHOLE: { name: "whole", className: "Whole" },
    },
  }),
);
afterAll(() => mf.dispose());

const get = async (path: string) => (await mf.dispatchFetch(`http://worker${path}`)).json();

it("brings a payment back after the workflow slept", { timeout: 20_000 }, async () => {
  expect(await get("/checkout")).toBe("Paid with BHD");
});

// The guide says to send `{ ...payment }`. This is why.
it("cannot save the value itself in a step, or send it over RPC", { timeout: 20_000 }, async () => {
  expect(await get("/whole")).toBe("DataCloneError");
  expect(await get("/rpc")).toEqual({
    whole: "DataCloneError",
    plain: "Card 4417",
    stored: "Card 4417",
  });
});

it("sends a plan to a Durable Object, which has it after a restart", async () => {
  expect(await get("/billing")).toEqual({
    empty: "Nothing yet",
    whole: "DataCloneError",
    charged: "5 seats, 6000 cents",
    restarted: true,
    last: "5 seats, 6000 cents",
    none: "NoPlan",
    current: 6000,
  });
});
