import { BlockList, isIP } from "node:net";
import { describe, expect, expectTypeOf, it } from "vite-plus/test";
import type { Result } from "cerojs";
import { Host, Ip, IpInterface, Url } from "cerojs/net";
import { expectError, expectOk } from "cerojs/testing";

const ip = (text: string) => expectOk(Ip.parse(text));
const net = (text: string) => expectOk(Ip.parseNetwork(text));

/** Repeatable random numbers below `max`. */
function random(seed: number) {
  return (max: number) => {
    seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0;
    return Math.floor((seed / 2 ** 32) * max);
  };
}

const VALID = [
  "0.0.0.0",
  "192.0.2.1",
  "255.255.255.255",
  "::",
  "::1",
  "1::",
  "2001:DB8:0:0:1:0:0:1",
  "1:0:0:2:0:0:0:3",
  "::ffff:192.0.2.1",
  "64:ff9b::10.0.0.1",
  "1:2:3:4:5:6:7:8",
  "1:2:3:4:5:6:1.2.3.4",
  "0:0:1:0:0:0:0:0",
  "2001:db8:0:1:1:1:1:1",
  "0000:0000:0000:0000:0000:ffff:255.255.255.255",
];
const INVALID = [
  "",
  "1.2.3",
  "1.2.3.4.5",
  "01.2.3.4",
  "256.0.0.1",
  "1.2.3.-1",
  " 1.2.3.4",
  "1.2.3.4\n",
  "1:2:3:4:5:6:7:8:9",
  "1::2::3",
  ":1::",
  "1:::2",
  ":",
  ":::",
  "::g",
  "12345::",
  "1:2:3:4:5:6:7::8",
  "::1.2.3",
  "1.2.3.4::",
  "::1:2:3:4:5:6:7:8",
  "1:2:3:4:5:6:7:1.2.3.4",
  "[::1]",
  "1".repeat(1000),
];

describe("Ip", () => {
  it("reads what node:net does, and writes what URL does", () => {
    expectTypeOf(Ip.parse("")).toEqualTypeOf<Result<Ip.Address, Ip.IpError>>();
    for (const text of VALID) {
      const address = ip(text);
      expect(address.version, text).toBe(isIP(text));
      expect(Ip.format(address)).toBe(
        address.version === 6 ? new URL(`http://[${text}]/`).hostname.slice(1, -1) : text,
      );
      expect(Ip.equals(ip(Ip.format(address)), address)).toBe(true);
    }
    for (const text of INVALID) {
      expect(isIP(text), text).toBe(0);
      expectError(Ip.parse(text), "IpError");
    }
    expectError(Ip.parse("fe80::1%eth0"), "IpError"); // node:net takes a zone
    expect(expectError(Ip.parse("x".repeat(1000)), "IpError").message.length).toBeLessThan(120);
  });

  it("agrees with node:net and URL on random text", () => {
    const next = random(1);
    const parts = ["0", "1", "ffff", "00", ":", ":", ":", "::", ".", "255", "256", "10.0.0.1", "g"];
    let valid = 0;
    for (let i = 0; i < 50_000; i++) {
      const text = Array.from({ length: 1 + next(15) }, () => parts[next(parts.length)]).join("");
      const address = Ip.parse(text);
      expect(address.ok ? address.value.version : 0, text).toBe(isIP(text));
      if (!address.ok || address.value.version === 4) continue;
      valid++;
      expect(Ip.format(address.value), text).toBe(
        new URL(`http://[${text}]/`).hostname.slice(1, -1),
      );
    }
    expect(valid).toBeGreaterThan(500);
  });

  it("copies the bytes it reads", () => {
    const bytes = Uint8Array.of(10, 0, 0, 1);
    const address = expectOk(Ip.fromBytes(bytes));
    bytes[0] = 0;
    expect(Ip.format(address)).toBe("10.0.0.1");
    expectError(Ip.fromBytes(new Uint8Array(5)), "IpError");
  });

  it("reads networks, and only those without bits after the prefix", () => {
    expectTypeOf(Ip.parseNetwork("")).toEqualTypeOf<Result<Ip.Network, Ip.CidrError>>();
    for (const text of ["10.0.0.0/8", "0.0.0.0/0", "192.0.2.1/32", "2001:db8:8000::/33", "::/0"])
      expect(Ip.formatNetwork(net(text))).toBe(text);
    for (const text of [
      "10.0.0.0/33",
      "10.0.0.0/08",
      "10.0.0.0",
      "10.0.0.0/",
      "::/129",
      "10.0.0.0/-1",
      "10.0.0/8",
      "/8",
      "10.0.0.0/8/8",
      "",
    ]) {
      expectError(Ip.parseNetwork(text), "CidrError");
    }
    expect(expectError(Ip.parseNetwork("10.0.0.1/8"), "CidrError").message).toContain("10.0.0.0/8");
  });

  it("matches networks as BlockList does", () => {
    const next = random(2);
    for (let i = 0; i < 3_000; i++) {
      const size = next(2) ? 4 : 16;
      const address = expectOk(Ip.fromBytes(Uint8Array.from({ length: size }, () => next(256))));
      const network = expectOk(Ip.network(address, next(size * 8 + 1)));
      const probe = { ...address, bytes: address.bytes.slice() };
      const bit = next(size * 8);
      probe.bytes[bit >> 3]! ^= 0x80 >> (bit & 7);

      const family = size === 4 ? "ipv4" : "ipv6";
      const list = new BlockList();
      list.addSubnet(Ip.format(address), network.prefix, family);
      const label = `${Ip.format(probe)} in ${Ip.formatNetwork(network)}`;
      expect(Ip.contains(network, address), label).toBe(true);
      expect(Ip.contains(network, probe), label).toBe(list.check(Ip.format(probe), family));
      expect(Ip.formatNetwork(net(Ip.formatNetwork(network)))).toBe(Ip.formatNetwork(network));
      expect(expectOk(Ip.fromMaskBytes(Ip.toMaskBytes(network)))).toEqual(network);
    }
    expect(Ip.contains(net("10.0.0.0/8"), ip("::ffff:10.1.2.3"))).toBe(false);
    expect(Ip.contains(net("::/0"), ip("10.0.0.1"))).toBe(false);
  });

  it("refuses a prefix that the version does not have", () => {
    for (const prefix of [-1, 33, 1.5, NaN])
      expectError(Ip.network(ip("10.0.0.1"), prefix), "CidrError");
  });

  it("reads netmasks", () => {
    expect([...Ip.toMaskBytes(net("10.0.0.0/12"))]).toEqual([10, 0, 0, 0, 255, 240, 0, 0]);
    for (const bytes of [
      [10, 0, 0, 0, 255, 0, 255, 0],
      [10, 0, 0, 1, 255, 0, 0, 0],
      [10, 0, 0, 0, 255],
      [10, 0, 0, 0, 0, 128, 0, 0],
    ]) {
      expectError(Ip.fromMaskBytes(Uint8Array.from(bytes)), "CidrError");
    }
  });

  // https://www.iana.org/assignments/iana-ipv4-special-registry and iana-ipv6-special-registry
  it("knows the ranges that are not public, to their edges", () => {
    const edges: [
      first: string,
      last: string,
      before: string | undefined,
      after: string | undefined,
    ][] = [
      ["0.0.0.0", "0.255.255.255", undefined, "1.0.0.0"],
      ["10.0.0.0", "10.255.255.255", "9.255.255.255", "11.0.0.0"],
      ["100.64.0.0", "100.127.255.255", "100.63.255.255", "100.128.0.0"],
      ["127.0.0.0", "127.255.255.255", "126.255.255.255", "128.0.0.0"],
      ["169.254.0.0", "169.254.255.255", "169.253.255.255", "169.255.0.0"],
      ["172.16.0.0", "172.31.255.255", "172.15.255.255", "172.32.0.0"],
      ["192.0.0.0", "192.0.0.255", "191.255.255.255", "192.0.1.0"],
      ["192.0.2.0", "192.0.2.255", "192.0.1.255", "192.0.3.0"],
      ["192.88.99.0", "192.88.99.255", "192.88.98.255", "192.88.100.0"],
      ["192.168.0.0", "192.168.255.255", "192.167.255.255", "192.169.0.0"],
      ["198.18.0.0", "198.19.255.255", "198.17.255.255", "198.20.0.0"],
      ["198.51.100.0", "198.51.100.255", "198.51.99.255", "198.51.101.0"],
      ["203.0.113.0", "203.0.113.255", "203.0.112.255", "203.0.114.0"],
      ["224.0.0.0", "255.255.255.255", "223.255.255.255", undefined],
      ["2001::", "2001:1ff:ffff::", "2000:ffff::", "2001:200::"],
      ["2001:db8::", "2001:db8:ffff::", "2001:db7:ffff::", "2001:db9::"],
      ["2002::", "2002:ffff::", "2001:ffff::", "2003::"],
      ["3fff::", "3fff:fff:ffff::", "3ffe:ffff::", "3fff:1000::"],
    ];
    for (const [first, last, before, after] of edges) {
      for (const text of [first, last]) expect(Ip.isPublic(ip(text)), text).toBe(false);
      for (const text of [before, after]) if (text) expect(Ip.isPublic(ip(text)), text).toBe(true);
    }
    for (const text of [
      "::",
      "::1",
      "100::1",
      "64:ff9b:1::1",
      "5f00::1",
      "fc00::1",
      "fd12::1",
      "fe80::1",
      "fec0::1",
      "ff02::1",
      "4000::1",
    ]) {
      expect(Ip.isPublic(ip(text)), text).toBe(false);
    }
    for (const text of ["2606:4700:4700::1111", "2620:4f:8000::1"])
      expect(Ip.isPublic(ip(text)), text).toBe(true);
    for (const prefix of ["::ffff:", "64:ff9b::"]) {
      expect(
        ["127.0.0.1", "169.254.169.254", "8.8.8.8"].map((v4) => Ip.isPublic(ip(prefix + v4))),
      ).toEqual([false, false, true]);
    }
  });
});

it("IpInterface keeps the address and gives its network", () => {
  const card = expectOk(IpInterface.parse("192.0.2.77/26"));
  expect(IpInterface.format(card)).toBe("192.0.2.77/26");
  expect(Ip.formatNetwork(expectOk(IpInterface.network(card)))).toBe("192.0.2.64/26");
  expect(expectOk(IpInterface.make(card.address, 26))).toEqual(card);
  expectError(IpInterface.make(card.address, 33), "CidrError");
  for (const text of ["1.2.3.4", "1.2.3.4/33", "::1/129", "1.2.3.4/-1", "x/8"])
    expectError(IpInterface.parse(text), "CidrError");
});

describe("Host", () => {
  it("reads domain names", () => {
    const longest = `${"a".repeat(63)}.${"b".repeat(63)}.${"c".repeat(63)}.${"d".repeat(61)}`;
    for (const text of [
      "mail.example.com.",
      "_dmarc.example.com",
      "localhost",
      "1.example",
      "0x7f.example",
      "xn--r8jz45g.jp",
      longest,
      `${longest}.`,
    ]) {
      expect(expectOk(Host.parseDomain(text))).toBe(text);
    }
    expect(expectOk(Host.parseDomain("Mail.Example.COM"))).toBe("mail.example.com");
    for (const text of [
      "",
      ".",
      "a..b",
      "a.com..",
      "-a.com",
      "a-.com",
      "a b.com",
      "a.com\n",
      "例え.jp",
      "1.2.3.456",
      "10.1",
      "0x7f000001",
      "a.0x",
      `${"a".repeat(64)}.com`,
      `${longest}d`,
    ]) {
      expectError(Host.parseDomain(text), "HostError");
    }
    const name = expectOk(Host.parseDomain("a.com"));
    expect(Host.toFullyQualified(name)).toBe("a.com.");
    expect(Host.toRelative(Host.toFullyQualified(name))).toBe("a.com");
  });

  it("reads and writes hosts with ports", () => {
    expectTypeOf(Host.parseHostPort("")).toEqualTypeOf<
      Result<Host.HostPort, Host.HostError | Host.PortError>
    >();
    for (const [text, written] of [
      ["EXAMPLE.com:0", "example.com:0"],
      ["10.0.0.1:65535", "10.0.0.1:65535"],
      ["[2001:DB8::1]:443", "[2001:db8::1]:443"],
    ] as const) {
      expect(Host.formatHostPort(expectOk(Host.parseHostPort(text)))).toBe(written);
    }
    for (const text of [
      "",
      "example.com",
      "::1:80",
      "[::1]",
      "[::1]80",
      "[1.2.3.4]:80",
      "[a.com]:80",
      ":80",
      "a:b:80",
      "http://a.com:80",
    ]) {
      expectError(Host.parseHostPort(text), "HostError");
    }
    for (const text of ["a.com:", "a.com:65536", "a.com:080", "a.com:x", "a.com:+1"])
      expectError(Host.parseHostPort(text), "PortError");
    expect(expectOk(Host.parse("[::1]"))).toEqual({ kind: "ip", address: ip("::1") });
    const host = expectOk(Host.parse("a.com"));
    expect(expectOk(Host.withPort(host, 80))).toEqual({ host, port: 80 });
    for (const port of [1.5, -1, 65536, NaN]) expectError(Host.withPort(host, port), "PortError");
  });
});

describe("Url.parsePublic", () => {
  it("accepts a public https URL and drops the fragment", () => {
    expectTypeOf(Url.parsePublic("")).toEqualTypeOf<Result<URL, Url.UrlError | Url.NotPublicUrl>>();
    expect(expectOk(Url.parsePublic("https://API.cliente.ec:443/hooks?x=1#frag")).href).toBe(
      "https://api.cliente.ec/hooks?x=1",
    );
    expect(expectOk(Url.parsePublic("https://例え.jp/")).hostname).toBe("xn--r8jz45g.jp");
  });

  it.each([
    ["http://cliente.ec/hook", "scheme"],
    ["file:///etc/passwd", "scheme"],
    ["https://user:pass@cliente.ec/hook", "credentials"],
    ["https://user@cliente.ec/hook", "credentials"],
    ["https://cliente.ec:8443/hook", "port"],
    ["https://127.0.0.1/hook", "ip"],
    ["https://169.254.169.254/latest", "ip"],
    ["https://169.254.169.254./latest", "ip"],
    ["https://2130706433/hook", "ip"],
    ["https://0x7f.1/hook", "ip"],
    ["https://0177.0.0.1/hook", "ip"],
    ["https://127.1/hook", "ip"],
    ["https://①②⑦.0.0.1/hook", "ip"],
    ["https://8.8.8.8/hook", "ip"],
    ["https://[::1]/hook", "ip"],
    ["https://[::ffff:127.0.0.1]/hook", "ip"],
    ["https://localhost/hook", "internal-name"],
    ["https://localhost./hook", "internal-name"],
    ["https://app.LOCALHOST/hook", "internal-name"],
    ["https://intranet/hook", "internal-name"],
    ["https://metadata.google.internal/", "internal-name"],
    ["https://metadata.google.internal./", "internal-name"],
    ["https://impresora.local/hook", "internal-name"],
    ["https://router.home.arpa/", "internal-name"],
  ] as const)("refuses %s", (text, reason) => {
    expect(expectError(Url.parsePublic(text), "NotPublicUrl").reason).toBe(reason);
  });

  it("refuses what is not a URL with a valid name", () => {
    for (const text of [
      "",
      "no es url",
      "/hook",
      "https://",
      "https://localhost../hook",
      "https://a..b/",
    ])
      expectError(Url.parsePublic(text), "UrlError");
  });
});
