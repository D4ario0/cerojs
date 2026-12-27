import { expect, expectTypeOf, it } from "vite-plus/test";
import { AddressResolver, Dns, Host, Ip } from "cerojs/net";
import { expectError, expectOk } from "cerojs/testing";

const name = (text: string) => expectOk(Host.parseDomain(text));
const ip = (text: string) => expectOk(Ip.parse(text));

/** What every resolver does, on the zone of `dns-server.ts`. */
export function dnsContract(resolver: () => Dns.Resolver): void {
  it("reads every type of record", async () => {
    const get = <T extends Dns.RecordType>(domain: string, type: T) =>
      expectOk(resolver().resolve(name(domain), type));
    expectTypeOf(await get("example.com", "MX")).toEqualTypeOf<Dns.RecordOf<"MX">[]>();
    const sorted = (await get("example.com", "A"))
      .map((record) => Ip.format(record.address))
      .sort();
    expect(sorted).toEqual(["192.0.2.1", "192.0.2.2"]);
    expect(await get("example.com.", "AAAA")).toEqual([
      { type: "AAAA", address: ip("2001:db8::1") },
    ]);
    expect(await get("example.com", "CAA")).toEqual([
      { type: "CAA", critical: true, tag: "issue", value: "pki.goog" },
    ]);
    expect(await get("www.example.com", "CNAME")).toEqual([{ type: "CNAME", name: "example.com" }]);
    expect(await get("example.com", "MX")).toEqual([
      { type: "MX", priority: 10, exchange: "mail.example.com" },
    ]);
    expect(await get("example.com", "NS")).toEqual([{ type: "NS", name: "ns1.example.com" }]);
    expect(await get("1.2.0.192.in-addr.arpa", "PTR")).toEqual([
      { type: "PTR", name: "example.com" },
    ]);
    expect(await get("example.com", "SOA")).toEqual([
      {
        type: "SOA",
        primary: "ns1.example.com",
        admin: "admin.example.com",
        serial: 4_000_000_000,
        refresh: 2,
        retry: 3,
        expire: 4,
        minimumTtl: 5,
      },
    ]);
    expect(await get("_sip._tcp.example.com", "SRV")).toEqual([
      { type: "SRV", priority: 1, weight: 2, port: 5060, target: "sip.example.com" },
    ]);
    expect(await get("example.com", "TXT")).toEqual([
      { type: "TXT", chunks: ["v=spf1 ", "-all é"] },
      { type: "TXT", chunks: ["second"] },
    ]);
  });

  it("follows a CNAME, and gives the root as a dot", async () => {
    expect(await expectOk(resolver().resolve(name("www.example.com"), "A"))).toEqual([
      { type: "A", address: ip("192.0.2.1") },
    ]);
    expect(await expectOk(resolver().resolve(name("nomail.example.com"), "MX"))).toEqual([
      { type: "MX", priority: 0, exchange: "." },
    ]);
  });

  it("tells a name without records from a server that fails", async () => {
    const missing = await expectError(
      resolver().resolve(name("nowhere.example.com"), "A"),
      "DnsNotFound",
    );
    expect(missing).toMatchObject({ domain: "nowhere.example.com", type: "A" });
    await expectError(resolver().resolve(name("example.com"), "SRV"), "DnsNotFound");
    expect(
      (await expectError(resolver().resolve(name("broken.example.com"), "A"), "DnsError"))
        .temporary,
    ).toBe(true);
    expect(
      (await expectError(resolver().resolve(name("refused.example.com"), "A"), "DnsError"))
        .temporary,
    ).toBe(false);
  });

  it("looks up addresses, and names of addresses", async () => {
    const dns = resolver();
    const lookup = async (domain: string, options?: Dns.LookupOptions) =>
      (await expectOk(Dns.lookup(dns, name(domain), options))).map(Ip.format);
    expect((await lookup("example.com")).sort()).toEqual(["192.0.2.1", "192.0.2.2", "2001:db8::1"]);
    expect(await lookup("example.com", { family: 6 })).toEqual(["2001:db8::1"]);
    expect(await lookup("www.example.com")).toEqual(["192.0.2.1"]); // without AAAA
    await expectError(Dns.lookup(dns, name("nowhere.example.com")), "DnsNotFound");
    await expectError(Dns.lookup(dns, name("broken.example.com")), "DnsError");
    expect(await expectOk(Dns.reverse(dns, ip("192.0.2.1")))).toEqual(["example.com"]);
  });

  it("goes from host:port to addresses to connect to", async () => {
    const dns = resolver();
    const resolve = async (target: string, options?: Dns.LookupOptions) =>
      (await expectOk(AddressResolver.resolve(dns, target, options))).map(
        ({ address, port }) => `${Ip.format(address)} ${port}`,
      );
    expect(await resolve("twice.example.com:443")).toEqual(["192.0.2.1 443"]);
    expect(await resolve("[::1]:80")).toEqual(["::1 80"]);
    await expectError(AddressResolver.resolve(dns, "local.example.com:1"), "DnsNotFound");
    await expectError(AddressResolver.resolve(dns, "10.0.0.1:80", { family: 6 }), "HostError");
    await expectError(AddressResolver.resolve(dns, "bad..name:80"), "HostError");
    await expectError(AddressResolver.resolve(dns, "example.com:x"), "PortError");
  });
}
