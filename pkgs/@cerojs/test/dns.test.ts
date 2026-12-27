import * as packet from "dns-packet";
import nodeDns from "node:dns/promises";
import { afterAll, describe, expect, it } from "vite-plus/test";
import { Dns, Host, Ip } from "cerojs/net";
import { resolver as doh } from "cerojs/net/dns/doh";
import { resolver as node } from "cerojs/net/dns/node";
import { expectError, expectOk } from "cerojs/testing";
import { dnsContract } from "./support/dns-contract.ts";
import { startDns } from "./support/dns-server.ts";

const server = await startDns();
afterAll(() => server.close());
const example = expectOk(Host.parseDomain("example.com"));

const custom = new nodeDns.Resolver({ timeout: 500, tries: 1 });
custom.setServers([server.udp]);

describe("over HTTPS", () => dnsContract(() => doh({ url: server.http })));
describe("node:dns", () => dnsContract(() => node(custom)));

it("takes the module of node:dns as it is", () => {
  node(nodeDns);
});

it("asks a question that can be cached, and keeps the query of the URL", async () => {
  await expectOk(doh({ url: `${server.http}/dns?key=1` }).resolve(example, "A"));
  const { url, accept } = server.seen.at(-1)!;
  expect(url).toMatch(/^\/dns\?key=1&dns=AAAB/); // id 0
  expect(accept).toBe("application/dns-message");
});

it("fails over HTTPS when there is no usable answer, and says if asking again can help", async () => {
  const ask = (path: string) =>
    expectError(doh({ url: server.http + path }).resolve(example, "A"), "DnsError");
  expect(await ask("/html")).toMatchObject({
    temporary: false,
    message: expect.stringContaining("not a DNS answer"),
  });
  expect(await ask("/404")).toMatchObject({ temporary: false, cause: { _tag: "StatusError" } });
  expect(await ask("/503")).toMatchObject({ temporary: true });
  const hanging = doh({
    timeoutMs: 20,
    fetch: (_, init) =>
      new Promise((_, reject) =>
        init.signal!.addEventListener("abort", () => reject(init.signal!.reason)),
      ),
  });
  expect(await expectError(hanging.resolve(example, "A"), "DnsError")).toMatchObject({
    temporary: true,
    cause: { _tag: "TimeoutError" },
  });
});

const answering = (bytes: Uint8Array) => doh({ fetch: async () => new Response(bytes.slice()) });
const mx = packet.encode({
  type: "response",
  questions: [{ type: "MX", name: "example.com" }],
  answers: [
    { type: "MX", name: "example.com", data: { preference: 1, exchange: "a.example.com" } },
  ],
});

it("fails on a broken answer, wherever it is cut or changed, without hanging", async () => {
  await expectOk(answering(mx).resolve(example, "MX"));
  for (let length = 0; length < mx.length; length++)
    await expectError(answering(mx.subarray(0, length)).resolve(example, "MX"), "DnsError");
  for (let i = 0; i < mx.length; i++) {
    for (const byte of [0, 0x3f, 0xc0, 0xff]) {
      const changed = Uint8Array.from(mx);
      changed[i] = byte;
      await answering(changed).resolve(example, "MX"); // a result either way: it never throws
    }
  }
});

it("reads compressed names, and refuses one that points to itself", async () => {
  const header = [0, 0, 0x80, 0, 0, 0, 0, 1, 0, 0, 0, 0];
  const record = (...data: number[]) => [0, 0, 2, 0, 1, 0, 0, 0, 0, 0, data.length, ...data]; // an NS of the root, data at 23
  const ask = (...bytes: number[]) =>
    answering(Uint8Array.from([...header, ...bytes])).resolve(example, "NS");
  header[7] = 2;
  const first = record(3, 0x4e, 0x2e, 0x20, 1, 0x62, 0); // "N. " and "b"
  const both = await expectOk(ask(...first, ...record(1, 0x61, 0xc0, 23)));
  expect(both.map((r) => r.name)).toEqual(["n\\.\\032.b", "a.n\\.\\032.b"]);
  header[7] = 1;
  await expectError(ask(...record(0xc0, 23)), "DnsError");
  await expectError(ask(...record(1, 0x61, 0xc0, 23)), "DnsError");
});

it("names the PTR records of an address", () => {
  const reverseName = (text: string) => Dns.reverseName(expectOk(Ip.parse(text)));
  expect(reverseName("192.0.2.1")).toBe("1.2.0.192.in-addr.arpa");
  expect(reverseName("2001:db8::1")).toBe(`1.${"0.".repeat(23)}8.b.d.0.1.0.0.2.ip6.arpa`);
});

it("fails for a server that is not a URL, and for a client that rejects with nothing", async () => {
  await expectError(doh({ url: "not a url" }).resolve(example, "A"), "DnsError");
  const silent = node({ resolve: () => Promise.reject(undefined) });
  await expectError(silent.resolve(example, "A"), "DnsError");
  const throwing = node({
    resolve: () => {
      throw new Error("now");
    },
  });
  await expectError(throwing.resolve(example, "A"), "DnsError");
});
