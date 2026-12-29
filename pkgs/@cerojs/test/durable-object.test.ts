import { afterAll, expect, it } from "vite-plus/test";
import { Miniflare, convertV4MiniflareOptions } from "miniflare";
import { bundle } from "./support/bundle.ts";

const worker = `
import { DurableObject } from "cloudflare:workers";
import { Result, TaggedClass, TaggedError } from "cerojs";
import { Fsm } from "cerojs/state";

class NumberUsed extends TaggedError("NumberUsed")<{ next: number }> {}
class SeriesClosed extends TaggedError("SeriesClosed") {}

const reserve = Result.fn("reserve")(async function* (storage: any, n: number) {
  if (n < 0) return yield* SeriesClosed.make();
  const next: number = (await storage.get("next")) ?? 1;
  if (n < next) return yield* NumberUsed.make({ next });
  await storage.put("next", n + 1);
  return { reserved: n, at: new Date(0) };
});

class Pending extends TaggedClass("Pending")<{ total: number }> {}
class Paid extends TaggedClass("Paid")<{ total: number; reference: string }> {
  get label() { return this.reference + ": " + this.total; }
}
const checkout = Fsm.define([Pending, Paid], {
  Pending: { confirm: ({ total }, reference: string) => Paid.make({ total, reference }) },
});

class Working extends TaggedClass("Working")<{ id: string }> {}
class Finished extends TaggedClass("Finished")<{ id: string; attempt: number }> {}
const job = (work: () => Promise<number>) => Fsm.define([Working, Finished], {
  Working: { run: async ({ id }) => Finished.make({ id, attempt: await work() }) },
});

export class Job extends DurableObject {
  get kv() { return (this.ctx as any).storage.kv; }
  live = job(async () => {
    const attempt = (this.kv.get("attempts") ?? 0) + 1;
    this.kv.put("attempts", attempt);
    if (attempt === 1) await new Promise(() => {}); // the object dies here
    return attempt;
  }).bind({ get: () => this.kv.get("job"), set: state => this.kv.put("job", state) });
  async begin() {
    this.kv.put("job", Working.make({ id: "a" }));
    this.live.resume();
    await this.ctx.storage.setAlarm(Date.now() + 200);
  }
  async crash() {
    await this.ctx.storage.sync();
    this.ctx.abort("crash");
  }
  async alarm() {
    this.live.resume().getOrThrow();
    (await this.live.settled()).getOrThrow();
  }
  state() { return this.kv.get("job"); }
}

export class Series extends DurableObject {
  async raw(n: number) {
    return await reserve(this.ctx.storage, n);
  }
  live() {
    const { kv } = (this.ctx as any).storage;
    return checkout.bind({
      get: () => kv.get("checkout") ?? Pending.make({ total: 500 }),
      set: state => kv.put("checkout", state),
      delete: () => kv.delete("checkout"),
    });
  }
  async forget() {
    this.live().delete().getOrThrow();
    return (this.ctx as any).storage.kv.get("checkout") === undefined;
  }
  async confirm(reference: string) {
    const { kv } = (this.ctx as any).storage;
    return this.live().send("confirm", reference).match({
      Ok: state => state.match({ Pending: () => "pending", Paid: paid => paid.label }),
      UnknownVariant: e => e.message,
      StoreError: e => e.message,
      TransitionError: e => e.message + ", " + (checkout.from(kv.get("checkout")).getOrThrow() as Paid).label,
    });
  }
  async reserve(n: number) {
    return Result.serialize(await reserve(this.ctx.storage, n));
  }
}

export default {
  async fetch(request: Request, env: any) {
    const url = new URL(request.url);
    const n = Number(url.searchParams.get("n"));
    const stub = env.SERIES.get(env.SERIES.idFromName("a"));
    if (url.pathname === "/confirm") return Response.json(await stub.confirm(url.searchParams.get("ref")));
    if (url.pathname === "/job") {
      const job = () => env.JOB.get(env.JOB.idFromName("a"));
      await job().begin();
      const before = await job().state();
      await job().crash().catch(() => {});
      const until = Date.now() + 5000;
      while ((await job().state())._tag === "Working" && Date.now() < until) await scheduler.wait(20);
      return Response.json([before, await job().state()]);
    }
    if (url.pathname === "/forget") return Response.json(await stub.forget());
    if (url.pathname === "/raw") {
      return stub.raw(n).then(
        (r: any) => Response.json({ isResult: Result.isResult(r) }),
        (e: Error) => Response.json({ rejected: e.name }),
      );
    }
    return Result.deserialize(await stub.reserve(n), [NumberUsed, SeriesClosed]).match({
      Ok: value => Response.json({ reserved: value.reserved, isDate: value.at instanceof Date }),
      NumberUsed: e => Response.json({ next: e.next, real: e instanceof NumberUsed }, { status: 409 }),
      SeriesClosed: () => new Response("null", { status: 410 }),
      DeserializeError: e => new Response(e.message, { status: 500 }),
    });
  },
};`;

const mf = new Miniflare(
  convertV4MiniflareOptions({
    modules: true,
    script: new TextDecoder().decode(await bundle(worker)),
    compatibilityDate: "2026-12-01",
    durableObjects: {
      SERIES: { className: "Series", useSQLite: true },
      JOB: { className: "Job", useSQLite: true },
    },
  }),
);
afterAll(() => mf.dispose());

const get = async (path: string) => {
  const response = await mf.dispatchFetch(`http://worker${path}`);
  return [response.status, await response.json()];
};

it("carries results out of a Durable Object over RPC", async () => {
  expect(await get("/?n=5")).toEqual([200, { reserved: 5, isDate: true }]);
  expect(await get("/?n=3")).toEqual([409, { next: 6, real: true }]);
  expect(await get("/?n=-1")).toEqual([410, null]);
});

it("needs serialize: a Result itself does not survive RPC", async () => {
  expect((await get("/raw?n=50"))[1]).not.toEqual({ isResult: true });
});

it("keeps the state of an Fsm in the storage between requests", async () => {
  expect(await get("/confirm?ref=r1")).toEqual([200, "r1: 500"]);
  expect(await get("/confirm?ref=r2")).toEqual([200, "Paid has no move for confirm, r1: 500"]);
  expect(await get("/forget")).toEqual([200, true]);
  expect(await get("/confirm?ref=r2")).toEqual([200, "r2: 500"]);
});

it("finishes the run of an Fsm in the alarm after the object died in it", async () => {
  expect(await get("/job")).toEqual([
    200,
    [
      { _tag: "Working", id: "a" },
      { _tag: "Finished", id: "a", attempt: 2 },
    ],
  ]);
});
