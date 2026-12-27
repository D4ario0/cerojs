import { Webhook } from "cerojs/webhook";
import { expectOk } from "cerojs/testing";
import { afterAll, afterEach, beforeEach, expect, it, vi } from "vite-plus/test";
import { orders } from "./schema.ts";
import { testDb } from "./test-db.ts";
import worker from "./worker.ts";

const { d1, db, close } = await testDb();
afterAll(close);
beforeEach(() => db.delete(orders));

const secret = `whsec_${btoa("a secret of the shop, 32 bytes..")}`;
const order = { id: "o-1", email: "ada@example.com", cents: 1250 };

afterEach(() => {
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

function setup(mail: () => Promise<Response> = async () => new Response()) {
  const fetch = vi.fn(mail);
  vi.stubGlobal("fetch", fetch);
  const env = { DB: d1, MAIL_URL: "https://mail.test/send", WEBHOOK_SECRET: secret };
  const post = async (body: string, signedWith = secret) =>
    worker.fetch(
      new Request("https://orders.test/webhooks/orders", {
        method: "POST",
        body,
        headers: await expectOk(Webhook.sign(body, { id: "msg-1", secret: signedWith })),
      }),
      env,
    );
  const rows = () => db.select().from(orders);
  return { rows, fetch, post };
}

/** Every line on the console, as text. */
function lines() {
  const seen: string[] = [];
  for (const method of ["debug", "info", "log", "warn", "error"] as const)
    vi.spyOn(console, method).mockImplementation(
      (...args) => void seen.push(JSON.stringify(args)),
    );
  return seen;
}

it("places a signed order once, and hides the email in the log", async () => {
  const seen = lines();
  const { rows, fetch, post } = setup();
  expect((await post(JSON.stringify(order))).status).toBe(201);
  expect((await post(JSON.stringify(order))).status).toBe(200);
  expect(await rows()).toEqual([order]);
  expect(fetch).toHaveBeenCalledOnce();
  expect(seen.join()).toContain("Order placed");
  expect(seen.join()).not.toContain(order.email);
});

it("answers for each thing that is wrong with the request", async () => {
  const { fetch, post } = setup();
  const other = `whsec_${btoa("the secret of someone else......")}`;
  expect((await post(JSON.stringify(order), other)).status).toBe(401);
  expect((await post("{")).status).toBe(400);
  expect((await post(JSON.stringify({ ...order, cents: -1 }))).status).toBe(422);
  expect(fetch).not.toHaveBeenCalled();
});

it("asks for the webhook again when its own secret is wrong", async () => {
  const seen = lines();
  const { post } = setup();
  const env = { DB: d1, MAIL_URL: "https://mail.test/send", WEBHOOK_SECRET: "not a secret" };
  const headers = await expectOk(Webhook.sign("{}", { id: "msg-1", secret }));
  const request = new Request("https://orders.test/webhooks/orders", {
    method: "POST",
    body: "{}",
    headers,
  });
  expect((await worker.fetch(request, env)).status).toBe(503);
  expect(seen.join()).toContain("InvalidKey");
  expect((await post("{")).status).toBe(400);
});

it("has no other route", async () => {
  const env = { DB: d1, MAIL_URL: "https://mail.test/send", WEBHOOK_SECRET: secret };
  const status = async (path: string, method: string) =>
    (await worker.fetch(new Request(`https://orders.test${path}`, { method }), env)).status;
  expect(await status("/", "POST")).toBe(404);
  expect(await status("/webhooks/orders", "GET")).toBe(404);
});

it("asks for the webhook again when the receipt was not sent", async () => {
  const seen = lines();
  const { rows, post } = setup(async () => new Response(null, { status: 400 }));
  expect((await post(JSON.stringify(order))).status).toBe(503);
  expect(await rows()).toEqual([]);
  expect(seen.join()).toContain("MailError");
});
