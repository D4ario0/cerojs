import { createHmac } from "node:crypto";
import { afterEach, beforeEach, expect, expectTypeOf, it, vi } from "vite-plus/test";
import type { Result } from "cerojs";
import type { CryptoError, InvalidKey } from "cerojs/crypto";
import { Redacted } from "cerojs/logging";
import { expectError, expectOk } from "cerojs/testing";
import { Webhook, type Secrets, type WebhookInvalid } from "cerojs/webhook";

// The vector of the reference libraries.
const secret = "whsec_MfKQ9r8GKYqrTwjUPD8ILPZIo2LaLaSw";
const other = "whsec_AAECAwQFBgcICQoLDA0ODxAREhMUFRYX";
const id = "msg_p5jXN8AQM9LWM0D4loKWxJek";
const at = 1614265330;
const body = '{"test": 2432232314}';
const signature = "v1,g0hM9SsE+OTPJTGt/tmIKtSyZlE3uFJELVlNIOLJ1OE=";
const wrong = "v1,Ceo5qEr07ixe2NLpvHk3FH9bwy/WavXrAFQ/9tdO6mc=";

const headers = (changes: Record<string, string | undefined> = {}) =>
  new Headers(
    Object.entries({
      "webhook-id": id,
      "webhook-timestamp": `${at}`,
      "webhook-signature": signature,
      ...changes,
    }).filter((entry): entry is [string, string] => entry[1] !== undefined),
  );
const reason = async (
  changes: Record<string, string | undefined>,
  text = body,
  secrets: Secrets = secret,
) => (await expectError(Webhook.verify(text, headers(changes), secrets), "WebhookInvalid")).reason;

beforeEach(() => void vi.useFakeTimers({ now: at * 1000, toFake: ["Date"] }));
afterEach(() => void vi.useRealTimers());

it("signs like the reference libraries", async () => {
  expect(
    await expectOk(Webhook.sign(body, { id, secret, timestamp: new Date(at * 1000 + 999) })),
  ).toEqual({
    "webhook-id": id,
    "webhook-timestamp": `${at}`,
    "webhook-signature": signature,
  });
});

it("verifies text and bytes, and gives the body back", async () => {
  expect(await expectOk(Webhook.verify(body, headers(), secret))).toEqual({
    id,
    timestamp: new Date(at * 1000),
    body,
  });
  const bytes = new TextEncoder().encode(body);
  expect((await expectOk(Webhook.verify(bytes, headers(), secret))).body).toBe(bytes);
});

it("signs bytes that are not UTF-8 as they are", async () => {
  const bytes = new Uint8Array([0xff, 0, 0xc3]);
  const signed = await expectOk(Webhook.sign(bytes, { id, secret }));
  const mac = createHmac("sha256", Buffer.from(secret.slice(6), "base64"))
    .update(`${id}.${at}.`)
    .update(bytes);
  expect(signed["webhook-signature"]).toBe(`v1,${mac.digest("base64")}`);
  await expectOk(Webhook.verify(bytes, new Headers(signed), secret));
});

it("reads the secret without its prefix, with spaces around it or redacted", async () => {
  for (const same of [secret.slice(6), ` ${secret}\n`, Redacted.make(secret)]) {
    await expectOk(Webhook.verify(body, headers(), same));
  }
});

it("lets either side replace its secret first", async () => {
  await expectOk(Webhook.verify(body, headers(), [other, secret]));
  const both = new Headers(await expectOk(Webhook.sign(body, { id, secret: [other, secret] })));
  expect(both.get("webhook-signature")!.split(" ")).toHaveLength(2);
  await expectOk(Webhook.verify(body, both, secret));
  await expectOk(Webhook.verify(body, both, other));
});

it("finds its signature among others and malformed ones", async () => {
  for (const list of [
    `${wrong} v2,abc ${signature} ${wrong}`,
    `v1 ${signature}`,
    `,,, v1,not,base64  ${signature}`,
  ]) {
    await expectOk(Webhook.verify(body, headers({ "webhook-signature": list }), secret));
  }
});

it("refuses other signatures", async () => {
  for (const one of [
    wrong,
    "v1,",
    signature.replace("v1", "v2"),
    signature.replace("v1", "v2a"),
    `${signature},extra`,
    signature.slice(0, -1),
  ]) {
    expect(await reason({ "webhook-signature": one })).toBe("signature");
  }
  expect(await reason({}, `${body} `)).toBe("signature");
  expect(await reason({ "webhook-id": "msg_other" })).toBe("signature");
  expect(await reason({ "webhook-timestamp": `${at + 1}` })).toBe("signature");
  expect(await reason({}, body, other)).toBe("signature");
});

it("refuses missing and malformed headers", async () => {
  for (const name of ["webhook-id", "webhook-timestamp", "webhook-signature"]) {
    expect(await reason({ [name]: undefined })).toBe("headers");
    expect(await reason({ [name]: "" })).toBe("headers");
  }
  for (const time of ["abc", `${at}abc`, `${at}.5`, "-1", "1e9", "9".repeat(400)]) {
    expect(await reason({ "webhook-timestamp": time })).toBe("headers");
  }
});

it("allows five minutes to each side, or what you say", async () => {
  for (const [now, options, ok] of [
    [at + 300, {}, true],
    [at + 301, {}, false],
    [at - 300, {}, true],
    [at - 301, {}, false],
    [at + 10, { toleranceSeconds: 9 }, false],
    [at + 900, { toleranceSeconds: 900 }, true],
  ] as const) {
    vi.setSystemTime(now * 1000);
    const result = Webhook.verify(body, headers(), secret, options);
    if (ok) await expectOk(result);
    else expect((await expectError(result, "WebhookInvalid")).reason).toBe("timestamp");
  }
});

it("fails for a bad secret without showing it", async () => {
  for (const bad of [
    "",
    "whsec_",
    "whsec_not base64!",
    "whpk_uWKK13PfwqyOgrqT0OrWKcS2uVD7e89+oUKnkoPjx7w=",
  ]) {
    const error = await expectError(Webhook.verify(body, headers(), bad), "InvalidKey");
    if (bad.length > 6) expect(JSON.stringify(error)).not.toContain(bad.slice(6));
    await expectError(Webhook.sign(body, { id, secret: bad }), "InvalidKey");
  }
});

it("refuses arguments that make no sense", async () => {
  for (const bad of ["", "a.b", "a b", "a\n", "ñ"])
    await expectError(Webhook.sign(body, { id: bad, secret }), "CryptoError");
  await expectError(Webhook.sign(body, { id, secret: [] }), "CryptoError");
  await expectError(Webhook.sign(body, { id, secret, timestamp: new Date(NaN) }), "CryptoError");
  await expectError(Webhook.verify(body, headers(), []), "CryptoError");
  await expectError(
    Webhook.verify(body, headers(), secret, { toleranceSeconds: NaN }),
    "CryptoError",
  );
});

it("keeps the type of the body and names its failures", () => {
  const verify = () => Webhook.verify(body as string, headers(), secret);
  type Verified = Awaited<ReturnType<typeof verify>>;
  expectTypeOf<Result.InferError<Verified>>().toEqualTypeOf<
    InvalidKey | WebhookInvalid | CryptoError
  >();
  expectTypeOf<Extract<Verified, { ok: true }>["value"]["body"]>().toEqualTypeOf<string>();
});
