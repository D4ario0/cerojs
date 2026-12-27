import { afterAll, expect, it } from "vite-plus/test";
import { Miniflare, convertV4MiniflareOptions } from "miniflare";
import { execFileSync } from "node:child_process";
import { mkdtempSync, readFileSync, rmSync } from "node:fs";
import { createServer } from "node:http";
import { tmpdir } from "node:os";
import { join } from "node:path";
import * as jose from "jose";
import type { AddressInfo } from "node:net";
import { generateKeyPairSync, X509Certificate } from "node:crypto";
import { rootCertificates } from "node:tls";
import { inflateSync } from "node:zlib";
import { bundle } from "./support/bundle.ts";
import { startDns } from "./support/dns-server.ts";
import { Zip } from "../src/encoding/index.ts";
import { expectOk } from "../src/testing.ts";

// workerd rejects timers, I/O and random values at module scope, so starting the Worker also checks
// that importing cerojs does no such work.
const pkcs1 = generateKeyPairSync("rsa", { modulusLength: 2048 }).privateKey.export({
  type: "pkcs1",
  format: "pem",
}) as string;
const worker = `
const PKCS1 = ${JSON.stringify(pkcs1)};
import { Panic, Result, Schema, TaggedClass, TaggedError } from "cerojs";
import { Base64, Compression, Json, Png, Utf8, Zip } from "cerojs/encoding";
import { Aead, ChaCha20, Hash, Kdf, KeyAgreement, KeyFormat, KeyWrap, Mac, SecureRandom, Sha3, Signature } from "cerojs/crypto";
import { Jwks, Jwt } from "cerojs/crypto/jose";
import { Pkcs12 } from "cerojs/crypto/pkcs12";
import { X509 } from "cerojs/crypto/x509";
import { Http, HttpClient } from "cerojs/http";
import { Qr, png, svg } from "cerojs/qr";
import { Logger, Redacted } from "cerojs/logging";
import { sink as otlp } from "cerojs/logging/sink/otlp";
import { AddressResolver, Ip, Url } from "cerojs/net";
import { resolver } from "cerojs/net/dns/doh";
import { Stream } from "cerojs/stream";
import { Webhook } from "cerojs/webhook";
import { AsyncLocalStorage } from "node:async_hooks";
import { DurableObject, waitUntil } from "cloudflare:workers";
import * as z from "zod";

const Order = z.object({
  id: z.number(),
  note: z.string(),
});

let keysFrom = "";
const keySet = Jwks.remote("https://auth.example.com/jwks", { fetch: (_, init) => fetch(keysFrom, init) });

const requests = new AsyncLocalStorage<{ requestId: string }>();
const lines: unknown[] = [];
const log = Logger.make({ sink: { write: line => lines.push(line) }, context: () => requests.getStore(), redact: ["password"] });
const consoleLog = Logger.make();
const sent: string[] = [];
const remote = Logger.make({ waitUntil, sink: { async write({ message }) { await scheduler.wait(50); sent.push(message); } } });

class InvalidId extends TaggedError("InvalidId")<{ input: string }> {}
class NotFound extends TaggedError("NotFound")<{ id: number }> {}

const parseId = Result.fn("parseId")(function* (input: string) {
  const id = Number(input);
  if (!Number.isInteger(id)) return yield* InvalidId.make({ input });
  return id;
});

const findUser = Result.fn("findUser")(async function* (input: string) {
  const id = yield* parseId(input);
  if (id !== 1) return yield* NotFound.make({ id });
  return { id, name: "Ada" };
});

class Pro extends TaggedClass("Pro")<{ seats: number }> {
  get priceCents() { return this.seats * 1200; }
}

export class Counter extends DurableObject {
  async tier() {
    await this.ctx.storage.put("tier", Pro.make({ seats: 5 }));
    return { ...Pro.make(await this.ctx.storage.get("tier") as any) };
  }
}

export default {
  async fetch(request: Request, env: any) {
    const path = new URL(request.url).pathname.slice(1);
    if (path === "order") {
      return Json.decode(Order, await request.text()).match({
        Ok: order => Response.json(Base64.encode(order.note)),
        JsonError: e => new Response(Json.stringify({ _tag: e._tag }).getOrThrow(), { status: 400 }),
        SchemaError: e => Response.json(e, { status: 422 }),
      });
    }
    if (path === "lines") {
      const notes = Stream.from(request.body)
        .decodeText()
        .lines()
        .map(line => Json.decode(Order, line))
        .map(async order => order.note.toUpperCase() + "\\n", { concurrency: 2 });
      return new Response(notes.encodeText().toReadable());
    }
    if (path === "http") {
      const to = new URL(request.url).searchParams.get("to")!;
      const tag = (error: { _tag: string }) => error._tag;
      return Response.json({
        retried: (await Http.get(to + "/retry", { retry: { times: 2, baseMs: 1 } }).json(z.object({ ok: z.boolean() }))).match({ Ok: value => value, Unknown: tag }),
        client: (await HttpClient.make(to, { auth: { type: "bearer", token: () => "t" }, retry: { times: 2, baseMs: 1 }, routes: { get: HttpClient.get("/{path}", { output: z.object({ ok: z.boolean() }) }) } }).get({ params: { path: "retry" } })).match({ Ok: value => value, Unknown: tag }),
        status: (await Http.get(to + "/404")).match({ Ok: () => "ok", Unknown: tag, StatusError: e => e.status }),
        waiting: (await Http.get(to + "/never", { timeoutMs: 50 })).match({ Ok: () => "ok", Unknown: e => tag(e.cause as any) }),
        reading: (await Http.get(to + "/half", { timeoutMs: 100 }).text()).match({ Ok: () => "ok", Unknown: e => tag(e.cause as any) }),
        invalid: (await Http.get("nope")).match({ Ok: () => "ok", Unknown: e => tag(e.cause as any) }),
      });
    }
    if (path === "net") {
      const dns = resolver({ url: new URL(request.url).searchParams.get("to")! });
      return Response.json({
        found: (await AddressResolver.resolve(dns, "example.com:443", { family: 6 })).match({ Ok: found => found.map(({ address }) => Ip.format(address)), Unknown: e => String(e.cause) }),
        missing: (await AddressResolver.resolve(dns, "nowhere.example.com:443")).match({ Ok: () => "ok", Unknown: e => (e.cause as any)._tag }),
        url: Url.parsePublic("https://2130706433/").match({ Ok: () => "ok", UrlError: e => e.message, NotPublicUrl: e => e.reason }),
      });
    }
    if (path === "otlp") {
      const url = new URL(request.url).searchParams.get("to")!;
      Logger.make({ waitUntil, sink: otlp({ url, service: "worker" }) }).info("from workerd");
      return new Response("ok");
    }
    if (path === "tier") {
      const tier = Pro.make(await env.COUNTER.get(env.COUNTER.idFromName("a")).tier());
      return Response.json(tier.match({ Pro: pro => pro.priceCents }));
    }
    if (path === "send") { remote.info("after the response"); return new Response("ok"); }
    if (path === "sent") return Response.json(sent);
    if (path === "log") {
      const stub = env.COUNTER.get(env.COUNTER.idFromName("a"));
      await requests.run({ requestId: "r1" }, async () => {
        await Promise.resolve();
        log.child("http").info("m", { password: "x", secret: Redacted.make("x"), error: NotFound.make({ id: 1 }), stub, request });
      });
      consoleLog.warn("console", { n: 1 });
      return Response.json(lines);
    }
    if (path === "panic") return Response.json(new Panic("broken", new Error("why")));
    if (path === "qr") {
      const qr = Qr.encode("https://example.com").getOrThrow();
      return Response.json([qr.render(svg()).getOrThrow().length, (await qr.render(png())).getOrThrow().length]);
    }
    if (path === "png") {
      const palette = [[255, 255, 255, 255], [0, 0, 0, 255]] as const;
      return new Response((await Png.encodeIndexed({ width: 2, height: 1, palette, pixels: new Uint8Array([0, 1]) })).getOrThrow());
    }
    if (path === "compression") {
      const formats = ["gzip", "deflate", "deflate-raw"] as const;
      const decoded: Record<string, string> = {};
      for (const format of formats) {
        const packed = (await Compression.compress(Utf8.encode(\`hello \${format}\`), format)).getOrThrow();
        const back = (await Compression.decompress(packed, format)).match({ Ok: Utf8.decode, CompressionError: e => e.message });
        decoded[format] = back.match({ Ok: text => text, Utf8Error: e => e.message });
      }
      return Response.json(decoded);
    }
    if (path === "jose") {
      const { searchParams } = new URL(request.url);
      keysFrom = searchParams.get("to")!;
      const claims = await Jwt.verify(await request.text(), keySet, { schema: z.object({ sub: z.string() }), issuer: "a", audience: "b" });
      return Response.json(claims.match({ Ok: ({ sub }) => sub, InvalidToken: e => e.reason, TokenExpired: e => e._tag, SchemaError: e => e._tag, JwksError: e => e.message }));
    }
    if (path === "webhook") {
      const secret = "whsec_MfKQ9r8GKYqrTwjUPD8ILPZIo2LaLaSw";
      const body = await request.text();
      const headers = new Headers((await Webhook.sign(body, { id: "msg_1", secret })).getOrThrow());
      const check = async (text: string, key: string) => (await Webhook.verify(text, headers, key)).match({
        Ok: ({ id, body }) => [id, body], WebhookInvalid: e => e.reason, InvalidKey: e => e._tag,
      });
      return Response.json([await check(body, secret), await check(body + " ", secret), await check(body, "whsec_")]);
    }
    if (path === "pkcs12") {
      const file = new Uint8Array(await request.arrayBuffer());
      const open = async (password: string, native?: boolean) => (await Pkcs12.parse(file, password, { native })).match({
        Ok: ({ keys, certificates }) => [Base64.encode(keys[0]!.pkcs8), ...certificates.map(({ der }) => X509.parse(der).getOrThrow().subject)],
        WrongPassword: e => e._tag, InvalidPkcs12: e => e._tag, UnsupportedAlgorithm: e => e.message,
      });
      return Response.json([await open("prueba"), await open("prueba", true), await open("prueba", false), await open("otra")]);
    }
    if (path === "verify") {
      const [ca, ...issued] = (await request.json() as string[]).map(pem => X509.parse(pem).getOrThrow());
      const answers = [];
      for (const cert of [ca!, ...issued]) answers.push((await X509.verify(cert, ca!)).match({ Ok: valid => valid, UnsupportedAlgorithm: e => e._tag }));
      const { signature } = issued[0]!;
      answers.push((await X509.verify({ ...issued[0]!, signature: signature.slice(1) }, ca!)).match({ Ok: valid => valid, UnsupportedAlgorithm: e => e._tag }));
      return Response.json(answers);
    }
    if (path === "x509") {
      const cert = X509.parse(await request.text());
      return cert.match({
        Ok: ({ subject, serialNumber, notAfter, publicKey }) => Response.json({ subject, serialNumber, notAfter, key: publicKey?.type }),
        InvalidCertificate: e => Response.json(e._tag),
      });
    }
    if (path === "crypto") {
      const tag = (error: { _tag: string }) => error._tag;
      const signatures: Record<string, unknown[]> = {};
      for (const [algorithm, curve] of [["Ed25519"], ["ECDSA"], ["ECDSA", "P-384"], ["ECDSA", "P-521"], ["RSA-PSS"], ["RSASSA-PKCS1-v1_5"]] as const) {
        const keys = (await Signature.generateKey(algorithm, curve && { curve })).getOrThrow();
        const signature = (await Signature.sign("hello", keys.privateKey)).getOrThrow();
        const name = algorithm + (curve ?? "");
        signatures[name] = [await Signature.verify("hello", signature, keys.publicKey)];
        for (const size of [0, 63, 64, 65, 96, 132, 384, 1000]) signatures[name].push(await Signature.verify("hello", new Uint8Array(size), keys.publicKey));
      }
      const key = (await Aead.generateKey({ extractable: true })).getOrThrow();
      const sealed = (await Aead.encrypt("hello", key)).getOrThrow();
      const wrapping = (await KeyWrap.generateKeyPair()).getOrThrow();
      const wrapped = (await KeyWrap.wrap(key, wrapping.publicKey)).getOrThrow();
      const mine = (await KeyAgreement.generateKey()).getOrThrow();
      const zero = (await KeyFormat.decode(new Uint8Array(32), "raw", { algorithm: "X25519", usages: [] })).getOrThrow();
      const { publicKey } = (await Signature.generateKey()).getOrThrow();
      const sign = { algorithm: "Ed25519", usages: ["sign"] } as const;
      const ids = Array.from({ length: 100 }, () => SecureRandom.uuidV7());
      return Response.json({
        signatures,
        digest: Base64.encode((await Hash.digest("abc")).getOrThrow()),
        sha3: Base64.encode((await Sha3.digest("abc")).getOrThrow()),
        chacha: await Promise.all([true, false].map(async native => {
          const key = ChaCha20.generateKey();
          const sealed = (await ChaCha20.encrypt("hello", key, { native, additionalData: "a" })).getOrThrow();
          const open = (additionalData: string) => ChaCha20.decrypt(sealed, key, { native: !native, additionalData }).flatMap(bytes => Utf8.decode(bytes)).match({ Ok: text => text, DecryptionFailed: tag, Utf8Error: tag });
          return [await open("a"), await open("b")];
        })),
        derived: ((await Kdf.hkdf(SecureRandom.randomBytes(32).getOrThrow(), { salt: new Uint8Array(16), info: "a" })).getOrThrow()).length,
        mac: (await Mac.key(new Uint8Array())).match({ Ok: () => "ok", InvalidKey: tag }),
        opened: (await Aead.decrypt(sealed, key).flatMap(bytes => Utf8.decode(bytes))).match({ Ok: text => text, Unknown: tag }),
        short: (await Aead.decrypt({ ...sealed, ciphertext: new Uint8Array(3) }, key)).match({ Ok: () => "ok", DecryptionFailed: tag }),
        unwrapped: (await KeyWrap.unwrap(wrapped, wrapping.privateKey, { algorithm: "AES-GCM", usages: ["decrypt"] })).match({ Ok: key => key.type, UnwrapFailed: tag }),
        notJwk: (await KeyWrap.unwrap(wrapped, wrapping.privateKey, { algorithm: "AES-GCM", usages: ["decrypt"], format: "jwk" })).match({ Ok: () => "ok", UnwrapFailed: tag }),
        zero: (await KeyAgreement.derive(mine.privateKey, zero)).match({ Ok: () => "ok", InvalidKey: tag }),
        keys: [
          await KeyFormat.decode("bad", "pem", sign),
          await KeyFormat.decode(new Uint8Array(9), "pkcs8", sign),
          await KeyFormat.decode({}, "jwk", sign),
          await KeyFormat.decode(null as any, "jwk", sign),
          await KeyFormat.decode((await KeyFormat.encode(publicKey, "pem")).getOrThrow(), "pem", sign),
        ].map(result => result.match({ Ok: () => "ok", InvalidKey: tag })),
        secrets: await Promise.all((["P-256", "P-384", "P-521"] as const).map(async curve => {
          const [a, b] = [(await KeyAgreement.generateKey("ECDH", { curve })).getOrThrow(), (await KeyAgreement.generateKey("ECDH", { curve })).getOrThrow()];
          const [x, y] = [(await KeyAgreement.derive(a.privateKey, b.publicKey)).getOrThrow(), (await KeyAgreement.derive(b.privateKey, a.publicKey)).getOrThrow()];
          return x.join() === y.join() && x.length;
        })),
        pkcs1: (await KeyFormat.decode(PKCS1, "pem", { algorithm: { name: "RSASSA-PKCS1-v1_5", hash: "SHA-256" }, usages: ["sign"] })).match({ Ok: key => key.type, InvalidKey: tag }),
        sorted: ids.join() === [...new Set(ids)].sort().join(),
      });
    }
    if (path === "zip") {
      const streamed = (async function* () {
        yield Utf8.encode("streamed ");
        yield Utf8.encode("content");
      })();
      return new Response(Zip.write([
        { path: "a.txt", content: "hello from workerd" },
        { path: "b.txt", content: streamed },
      ]).toReadable());
    }
    return findUser(path).match({
      Ok: user => Response.json(user),
      InvalidId: e => Response.json(e, { status: 400 }),
      NotFound: e => Response.json(e, { status: 404 }),
    });
  },
};`;

const mf = new Miniflare(
  convertV4MiniflareOptions({
    modules: true,
    script: new TextDecoder().decode(await bundle(worker)),
    compatibilityDate: "2026-12-01",
    compatibilityFlags: ["nodejs_als"],
    durableObjects: { COUNTER: "Counter" },
  }),
);
afterAll(() => mf.dispose());

it.each([
  ["1", 200, { id: 1, name: "Ada" }],
  ["x", 400, { _tag: "InvalidId", input: "x" }],
  ["2", 404, { _tag: "NotFound", id: 2 }],
  ["panic", 200, { _tag: "Panic", message: "broken", cause: { message: "why" } }],
] as const)("runs in workerd: /%s", async (path, status, body) => {
  const response = await mf.dispatchFetch(`http://worker/${path}`);
  expect(response.status).toBe(status);
  expect(await response.json()).toMatchObject(body);
});

it.each([
  ['{"id":1,"note":"h\u00e9"}', 200, "aMOp"],
  ["{", 400, { _tag: "JsonError" }],
  ['{"id":"1","note":""}', 422, { _tag: "SchemaError", issues: [{ path: ["id"] }] }],
] as const)("decodes a request body in workerd: %s", async (body, status, expected) => {
  const response = await mf.dispatchFetch("http://worker/order", { method: "POST", body });
  expect(response.status).toBe(status);
  const json = await response.json();
  if (typeof expected === "string") expect(json).toBe(expected);
  else expect(json).toMatchObject(expected);
});

it("streams a request body into a response in workerd", async () => {
  const body = Array.from({ length: 5_000 }, (_, id) =>
    JSON.stringify({ id, note: `n${id}é` }),
  ).join("\n");
  const response = await mf.dispatchFetch("http://worker/lines", { method: "POST", body });
  const lines = (await response.text()).split("\n");
  expect(lines.length).toBe(5_001);
  expect(lines[4_999]).toBe("N4999É");
});

it("logs in workerd, with the request's context and without calling a stub", async () => {
  const response = await mf.dispatchFetch("http://worker/log");
  expect(await response.json()).toEqual([
    {
      timestamp: expect.any(String),
      level: "info",
      category: ["http"],
      message: "m",
      requestId: "r1",
      password: "[Redacted]",
      secret: "[Redacted]",
      error: expect.objectContaining({ _tag: "NotFound", id: 1 }),
      stub: expect.anything(),
      request: {},
    },
  ]);
});

it("finishes sending logs after the response in workerd", async () => {
  expect(await (await mf.dispatchFetch("http://worker/send")).text()).toBe("ok");
  await expect
    .poll(async () => (await mf.dispatchFetch("http://worker/sent")).json())
    .toEqual(["after the response"]);
});

it("sends logs over OTLP after the response in workerd", async () => {
  const bodies: string[] = [];
  const server = createServer(async (request, response) => {
    let body = "";
    for await (const chunk of request) body += chunk;
    bodies.push(body);
    response.end("{}");
  });
  await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
  try {
    const to = `http://127.0.0.1:${(server.address() as AddressInfo).port}/v1/logs`;
    expect(
      await (await mf.dispatchFetch(`http://worker/otlp?to=${encodeURIComponent(to)}`)).text(),
    ).toBe("ok");
    await expect.poll(() => bodies.length).toBe(1);
    expect(bodies[0]).toContain("from workerd");
  } finally {
    server.close();
  }
});

it("sends requests in workerd, with retries and a timeout that covers the body", async () => {
  let tries = 0;
  const server = createServer((request, response) => {
    if (request.url === "/retry") response.writeHead(++tries < 3 ? 503 : 200).end('{"ok":true}');
    if (request.url === "/404") response.writeHead(404).end();
    if (request.url === "/half") response.writeHead(200).write("half");
  });
  await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
  try {
    const to = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
    const response = await mf.dispatchFetch(`http://worker/http?to=${encodeURIComponent(to)}`);
    expect(await response.json()).toEqual({
      retried: { ok: true },
      client: { ok: true },
      status: 404,
      waiting: "TimeoutError",
      reading: "TimeoutError",
      invalid: "FetchError",
    });
  } finally {
    server.closeAllConnections();
    server.close();
  }
});

it("asks DNS over HTTPS and checks a URL in workerd", async () => {
  const server = await startDns();
  try {
    const response = await mf.dispatchFetch(
      `http://worker/net?to=${encodeURIComponent(server.http)}`,
    );
    expect(await response.json()).toEqual({
      found: ["2001:db8::1"],
      missing: "DnsNotFound",
      url: "ip",
    });
  } finally {
    server.close();
  }
});

it("takes a TaggedClass through the storage and the RPC of a Durable Object", async () => {
  expect(await (await mf.dispatchFetch("http://worker/tier")).json()).toBe(6000);
});

it("compresses and decompresses gzip, deflate and deflate-raw in workerd", async () => {
  const response = await mf.dispatchFetch("http://worker/compression");
  expect(await response.json()).toEqual({
    gzip: "hello gzip",
    deflate: "hello deflate",
    "deflate-raw": "hello deflate-raw",
  });
});

it("writes a ZIP archive, with a streamed entry, from workerd", async () => {
  const response = await mf.dispatchFetch("http://worker/zip");
  const archive = new Uint8Array(await response.arrayBuffer());
  const files = expectOk(Zip.read(archive));
  expect(files.map((f) => f.path)).toEqual(["a.txt", "b.txt"]);
  expect(new TextDecoder().decode(await expectOk(files[0]!.bytes()))).toBe("hello from workerd");
  expect(new TextDecoder().decode(await expectOk(files[1]!.bytes()))).toBe("streamed content");
});

it("signs, encrypts and reads keys in workerd, with the same failures as Node", async () => {
  const response = await mf.dispatchFetch("http://worker/crypto");
  const valid = [true, ...Array(8).fill(false)];
  expect(await response.json()).toEqual({
    signatures: {
      Ed25519: valid,
      ECDSA: valid,
      "ECDSAP-384": valid,
      "ECDSAP-521": valid,
      "RSA-PSS": valid,
      "RSASSA-PKCS1-v1_5": valid,
    },
    digest: "ungWv48Bz+pBQUDeXa4iI7ADYaOWF3qctBD/YfIAFa0=",
    chacha: [
      ["hello", "DecryptionFailed"],
      ["hello", "DecryptionFailed"],
    ],
    sha3: "Ophdp0/iJbIEXBcta9OQvYVfCG4+nVJbRr/iRRFDFTI=",
    derived: 32,
    mac: "InvalidKey",
    opened: "hello",
    short: "DecryptionFailed",
    unwrapped: "secret",
    notJwk: "UnwrapFailed",
    zero: "InvalidKey",
    keys: Array(5).fill("InvalidKey"),
    secrets: [32, 48, 66],
    pkcs1: "private",
    sorted: true,
  });
});

it("draws a QR code in workerd", async () => {
  const [svg, png] = (await (await mf.dispatchFetch("http://worker/qr")).json()) as [
    number,
    number,
  ];
  expect(svg).toBeGreaterThan(1000);
  expect(png).toBeGreaterThan(100);
});

it("writes a PNG in workerd", async () => {
  const image = Buffer.from(await (await mf.dispatchFetch("http://worker/png")).arrayBuffer());
  const data = image.indexOf("IDAT");
  expect([
    ...inflateSync(image.subarray(data + 4, data + 4 + image.readUInt32BE(data - 4))),
  ]).toEqual([0, 0b01000000]);
});

it("signs and checks webhooks in workerd", async () => {
  const response = await mf.dispatchFetch("http://worker/webhook", { method: "POST", body: "{}" });
  expect(await response.json()).toEqual([["msg_1", "{}"], "signature", "InvalidKey"]);
});

it("reads certificates in workerd", async () => {
  const read = async (body: string) =>
    (await mf.dispatchFetch("http://worker/x509", { method: "POST", body })).json();
  const pem = rootCertificates[0]!;
  const theirs = new X509Certificate(pem);
  expect(await read(pem)).toEqual({
    subject: theirs.subject.split("\n").reverse().join(","),
    serialNumber: BigInt(`0x${theirs.serialNumber}`).toString(),
    notAfter: Date.parse(theirs.validTo) / 1000,
    key: theirs.publicKey.asymmetricKeyType!.toUpperCase(),
  });
  expect(await read("nope")).toBe("InvalidCertificate");
});

it("opens .p12 files in workerd, new and old", async () => {
  const dir = mkdtempSync(join(tmpdir(), "cerojs-workers-"));
  try {
    const openssl = (...args: string[]) =>
      execFileSync("openssl", args, { cwd: dir, stdio: "pipe" });
    openssl(
      "req",
      "-x509",
      "-newkey",
      "rsa:2048",
      "-nodes",
      "-keyout",
      "k.pem",
      "-out",
      "c.pem",
      "-subj",
      "/CN=firma",
      "-days",
      "2",
    );
    const key = openssl("pkcs8", "-topk8", "-nocrypt", "-in", "k.pem", "-outform", "DER").toString(
      "base64",
    );
    for (const options of [[], ["-legacy"], ["-keypbe", "AES-192-CBC"]]) {
      openssl(
        "pkcs12",
        "-export",
        "-inkey",
        "k.pem",
        "-in",
        "c.pem",
        "-passout",
        "pass:prueba",
        "-out",
        "f.p12",
        ...options,
      );
      const response = await mf.dispatchFetch("http://worker/pkcs12", {
        method: "POST",
        body: readFileSync(join(dir, "f.p12")),
      });
      const opened = [key, "CN=firma"];
      expect(await response.json()).toEqual([opened, opened, opened, "WrongPassword"]);
    }
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

it("verifies tokens in workerd, with keys that requests share", async () => {
  const pairs = await Promise.all(
    ["EdDSA", "ES256", "ES512", "RS256", "PS384"].map(async (alg) => ({
      alg,
      ...(await jose.generateKeyPair(alg, { extractable: true })),
    })),
  );
  const keys = await Promise.all(
    pairs.map(async ({ alg, publicKey }) => ({ ...(await jose.exportJWK(publicKey)), kid: alg })),
  );
  const server = createServer(
    (_, response) => void setTimeout(() => response.end(JSON.stringify({ keys })), 50),
  );
  await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
  try {
    const to = encodeURIComponent(`http://127.0.0.1:${(server.address() as AddressInfo).port}`);
    const verify = async (token: string) =>
      (
        await mf.dispatchFetch(`http://worker/jose?to=${to}`, { method: "POST", body: token })
      ).json();
    const sign = (alg: string, key: CryptoKey) =>
      new jose.SignJWT({ sub: alg })
        .setProtectedHeader({ alg, kid: alg })
        .setIssuer("a")
        .setAudience("b")
        .setExpirationTime("1m")
        .sign(key);
    const tokens = await Promise.all(
      pairs.map(({ alg, privateKey }) => sign(alg, privateKey as CryptoKey)),
    );
    // All at once, before any has loaded the keys, and again with the keys that one of them left.
    for (let i = 0; i < 2; i++)
      expect(await Promise.all(tokens.map(verify))).toEqual(pairs.map(({ alg }) => alg));
    const [head, body] = tokens[0]!.split(".");
    expect(await verify(`${head}.${body}.${Buffer.alloc(63, 1).toString("base64url")}`)).toBe(
      "signature",
    );
  } finally {
    server.close();
  }
});

it("checks who issued a certificate in workerd", async () => {
  const dir = mkdtempSync(join(tmpdir(), "cerojs-workers-"));
  try {
    const openssl = (...args: string[]) =>
      execFileSync("openssl", args, { cwd: dir, stdio: "pipe" });
    const pem = (name: string) => readFileSync(join(dir, `${name}.pem`), "utf8");
    for (const [algorithm, option, ...hashes] of [
      ["RSA", "rsa_keygen_bits:2048", "-sha256", "-sha512"],
      ["EC", "ec_paramgen_curve:P-384", "-sha384", "-sha256"],
      ["EC", "ec_paramgen_curve:P-521", "-sha512"],
      ["ED25519", "", "-sha256"],
    ]) {
      openssl(
        "genpkey",
        "-algorithm",
        algorithm!,
        ...(option ? ["-pkeyopt", option] : []),
        "-out",
        "ca.key",
      );
      openssl(
        "req",
        "-x509",
        "-new",
        "-key",
        "ca.key",
        "-subj",
        "/CN=ca",
        "-days",
        "2",
        "-addext",
        "keyUsage=critical,keyCertSign",
        "-out",
        "ca.pem",
      );
      const issued = hashes.map((hash) => {
        openssl("req", "-new", "-key", "ca.key", "-subj", "/CN=leaf", "-out", "leaf.csr");
        openssl(
          "x509",
          "-req",
          "-in",
          "leaf.csr",
          "-CA",
          "ca.pem",
          "-CAkey",
          "ca.key",
          "-days",
          "2",
          hash,
          "-out",
          "leaf.pem",
        );
        return pem("leaf");
      });
      const response = await mf.dispatchFetch("http://worker/verify", {
        method: "POST",
        body: JSON.stringify([pem("ca"), ...issued]),
      });
      expect(await response.json()).toEqual([true, ...issued.map(() => true), false]);
    }
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});
