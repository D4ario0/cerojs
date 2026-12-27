import { execFileSync } from "node:child_process";
import { createHmac, createPrivateKey, X509Certificate } from "node:crypto";
import { mkdtempSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterAll, beforeAll, describe, expect, it, vi } from "vite-plus/test";
import { KeyFormat, Signature } from "cerojs/crypto";
import { Pkcs12 } from "cerojs/crypto/pkcs12";
import { X509 } from "cerojs/crypto/x509";
import { Redacted } from "cerojs/logging";
import { expectError, expectOk } from "cerojs/testing";
import { octets, read, sequence, write, type Element } from "../src/crypto/encoding/der.ts";
import { deriveKey } from "../src/crypto/legacy/pkcs12-kdf.ts";
import { workLimit } from "../src/crypto/pkcs12/decrypt.ts";

const PASSWORD = "contraseña ñ";
let dir = "";
const openssl = (...args: string[]) => execFileSync("openssl", args, { cwd: dir, stdio: "pipe" });
const file = (name: string) => new Uint8Array(readFileSync(join(dir, name)));
const pkcs8 = (name: string) =>
  new Uint8Array(
    createPrivateKey(readFileSync(join(dir, name))).export({ type: "pkcs8", format: "der" }),
  );
const certificate = (name: string) =>
  new Uint8Array(new X509Certificate(readFileSync(join(dir, name))).raw);

/** Make a `.p12` of the RSA key, its certificate and the one of the other key. */
function make(options: string[], { password = PASSWORD, key = "rsa" } = {}): Uint8Array {
  openssl(
    "pkcs12",
    "-export",
    "-inkey",
    `${key}.key`,
    "-in",
    `${key}.pem`,
    "-certfile",
    "ec.pem",
    "-name",
    "Firma ñ",
    "-passout",
    `pass:${password}`,
    "-out",
    "out.p12",
    ...options,
  );
  return file("out.p12");
}

beforeAll(() => {
  dir = mkdtempSync(join(tmpdir(), "cerojs-p12-"));
  openssl(
    "req",
    "-x509",
    "-newkey",
    "rsa:2048",
    "-nodes",
    "-keyout",
    "rsa.key",
    "-out",
    "rsa.pem",
    "-subj",
    "/CN=rsa",
    "-days",
    "30",
  );
  openssl(
    "req",
    "-x509",
    "-newkey",
    "ec",
    "-pkeyopt",
    "ec_paramgen_curve:P-256",
    "-nodes",
    "-keyout",
    "ec.key",
    "-out",
    "ec.pem",
    "-subj",
    "/CN=ec",
    "-days",
    "30",
  );
});
afterAll(() => rmSync(dir, { recursive: true, force: true }));

const kinds: [name: string, options: string[]][] = [
  ["what OpenSSL writes today", []],
  [
    "AES-128 and a SHA-1 check",
    ["-keypbe", "AES-128-CBC", "-certpbe", "AES-128-CBC", "-macalg", "sha1"],
  ],
  ["AES-192", ["-keypbe", "AES-192-CBC", "-certpbe", "AES-192-CBC"]],
  ["PBES2 with 3DES", ["-keypbe", "DES-EDE3-CBC", "-certpbe", "DES-EDE3-CBC"]],
  ["what old programs write: 3DES and RC2 of 40 bits", ["-legacy"]],
  [
    "3DES with two keys and RC2 of 128 bits",
    ["-legacy", "-keypbe", "PBE-SHA1-2DES", "-certpbe", "PBE-SHA1-RC2-128", "-macalg", "sha1"],
  ],
  ["no encryption", ["-keypbe", "NONE", "-certpbe", "NONE"]],
  ["one iteration", ["-iter", "1", "-maciter"]],
];

describe.each([undefined, true, false])("Pkcs12.parse with native: %s", (native) => {
  it.each(kinds)("opens %s", async (_, options) => {
    const bytes = make(options);
    const before = bytes.slice();
    const { keys, certificates } = await expectOk(Pkcs12.parse(bytes, PASSWORD, { native }));
    expect(bytes).toEqual(before);
    expect(keys).toEqual([
      {
        pkcs8: pkcs8("rsa.key"),
        publicKey: {
          type: "RSA",
          modulus: expect.any(Uint8Array),
          exponent: Uint8Array.of(1, 0, 1),
        },
        friendlyName: "Firma ñ",
        localKeyId: expect.any(Uint8Array),
      },
    ]);
    expect(certificates.map(({ der }) => der)).toEqual([
      certificate("rsa.pem"),
      certificate("ec.pem"),
    ]);
    expect(certificates[0]).toMatchObject({
      friendlyName: "Firma ñ",
      localKeyId: keys[0]!.localKeyId,
    });
    await expectError(Pkcs12.parse(bytes, "otra", { native }), "WrongPassword");
  });
});

it("gives a key that signs, and that finds its certificate", async () => {
  const { keys, certificates } = await expectOk(Pkcs12.parse(make([]), Redacted.make(PASSWORD)));
  const key = keys[0];
  const found = certificates
    .map(({ der }) => expectOk(X509.parse(der)))
    .filter((cert) => cert.publicKey?.type === "RSA");
  expect(found.map((cert) => cert.publicKey)).toEqual([key!.publicKey]);
  const algorithm = { name: "RSASSA-PKCS1-v1_5", hash: "SHA-256" };
  const privateKey = await expectOk(
    KeyFormat.decode(key!.pkcs8, "pkcs8", { algorithm, usages: ["sign"] }),
  );
  const publicKey = await expectOk(
    KeyFormat.decode(found[0]!.spki, "spki", { algorithm, usages: ["verify"] }),
  );
  expect(
    await Signature.verify("hi", await expectOk(Signature.sign("hi", privateKey)), publicKey),
  ).toBe(true);
  // Clearing the secret leaves the public half.
  key!.pkcs8.fill(0);
  expect(found[0]!.publicKey).toEqual(key!.publicKey);
});

it("opens a file with an EC key, with an empty password", async () => {
  const { keys } = await expectOk(Pkcs12.parse(make([], { password: "", key: "ec" }), ""));
  expect(keys[0]!.publicKey).toBeUndefined();
  expect(keys[0]!.pkcs8).toEqual(pkcs8("ec.key"));
});

it("names what it does not support", async () => {
  const tags = async (options: string[]) =>
    (await expectError(Pkcs12.parse(make(options), PASSWORD), "UnsupportedAlgorithm")).oid;
  expect(await tags(["-legacy", "-keypbe", "PBE-SHA1-RC4-128"])).toBe("1.2.840.113549.1.12.1.1");
  expect(await tags(["-macalg", "sha512"])).toBe("2.16.840.1.101.3.4.2.3");
  expect(await tags(["-keypbe", "CAMELLIA-256-CBC"])).toBe("1.2.392.200011.61.1.1.1.4");
});

it("refuses a file without a password check, and what is not a file", async () => {
  await expectError(Pkcs12.parse(make(["-nomac"]), PASSWORD), "InvalidPkcs12");
  for (const bytes of [
    new Uint8Array(),
    Uint8Array.of(0x30, 0),
    Buffer.from("nope"),
    certificate("rsa.pem"),
    new Uint8Array(17 * 1024 * 1024),
  ]) {
    await expectError(Pkcs12.parse(bytes, PASSWORD), "InvalidPkcs12");
  }
});

it("says it when the platform refuses the iterations or the size of the key", async () => {
  const refusing = (name: "deriveBits" | "importKey", when: (args: any[]) => boolean) =>
    ({
      subtle: new Proxy(crypto.subtle, {
        get:
          (target, key: keyof SubtleCrypto) =>
          (...args: any[]): unknown => {
            if (key === name && when(args))
              return Promise.reject(new DOMException("no", "NotSupportedError"));
            return (target[key] as Function).apply(target, args);
          },
      }),
    }) as unknown as Crypto;
  const refused = await expectError(
    Pkcs12.parse(make([]), PASSWORD, { provider: refusing("deriveBits", () => true) }),
    "UnsupportedAlgorithm",
  );
  expect(refused.message).toContain("2048 iterations");
  const size = await expectError(
    Pkcs12.parse(make(kinds[2]![1]), PASSWORD, {
      provider: refusing("importKey", (args) => args[2] === "AES-CBC"),
    }),
    "UnsupportedAlgorithm",
  );
  expect(size.message).toContain("192 bits");
});

// Files made by hand, to reach what OpenSSL does not write.
const oid = (hex: string) => write(6, Buffer.from(hex, "hex"));
const DATA = oid("2a864886f70d010701");
const integer = (n: number) =>
  write(
    2,
    Uint8Array.of(
      ...(n > 0x7fffff
        ? [n >> 24, n >> 16, n >> 8, n]
        : n > 0x7fff
          ? [n >> 16, n >> 8, n]
          : n > 127
            ? [n >> 8, n]
            : [n]),
    ),
  );
const SHA1 = write(0x30, oid("2b0e03021a"), write(5));

/** A file with a right MAC for these contents. */
function sealed(
  contents: Uint8Array,
  {
    iterations = 1,
    claimed = iterations,
    password = "x",
  }: { iterations?: number; claimed?: number; password?: string | null } = {},
): Uint8Array {
  const salt = new Uint8Array(8);
  const key = deriveKey(password, { hash: "SHA-1", purpose: "mac", salt, iterations, length: 20 });
  const mac = createHmac("sha1", key).update(contents).digest();
  return write(
    0x30,
    integer(3),
    write(0x30, DATA, write(0xa0, write(4, contents))),
    write(0x30, write(0x30, SHA1, write(4, mac)), write(4, salt), integer(claimed)),
  );
}
const bag = (type: number, value: Uint8Array, ...rest: Uint8Array[]) =>
  write(
    0x30,
    oid(`2a864886f70d010c0a01${type.toString(16).padStart(2, "0")}`),
    write(0xa0, value),
    ...rest,
  );
const safe = (...bags: Uint8Array[]) =>
  write(0x30, write(0x30, DATA, write(0xa0, write(4, write(0x30, ...bags)))));

it("limits the work, before doing it", async () => {
  for (const claimed of [0, 2_000_001, 0x7fffffff]) {
    expect(
      (await expectError(Pkcs12.parse(sealed(safe(), { claimed }), "x"), "InvalidPkcs12")).message,
    ).toContain("iterations");
  }
  // And that of the whole file, however it is split
  const iterations = workLimit();
  const field = (n: number) => read(integer(n));
  for (let i = 0; i < 4; i++) expect(iterations(field(1_000_000), 2)).toBe(1_000_000);
  expect(() => iterations(field(1), 1)).toThrow("too many iterations");
});

it("reads bags inside bags up to a limit, several keys, and skips other secrets", async () => {
  const key = pkcs8("rsa.key");
  const nested = (depth: number): Uint8Array =>
    depth === 0 ? bag(1, key) : bag(6, write(0x30, nested(depth - 1)));
  const { keys } = await expectOk(
    Pkcs12.parse(sealed(safe(nested(4), bag(1, key), bag(5, write(0x30)))), "x"),
  );
  expect(keys.map(({ pkcs8 }) => pkcs8)).toEqual([key, key]);
  await expectError(Pkcs12.parse(sealed(safe(nested(5))), "x"), "InvalidPkcs12");
});

it("tells no password from an empty one", async () => {
  await expectOk(Pkcs12.parse(sealed(safe(), { password: null }), null));
  await expectError(Pkcs12.parse(sealed(safe(), { password: null }), ""), "WrongPassword");
});

it("reads BER: open lengths, and contents in pieces", async () => {
  const open = (tag: number, ...parts: Uint8Array[]) =>
    Buffer.concat([Buffer.of(tag, 0x80), ...parts, Buffer.of(0, 0)]);
  const loose = ({ tag, raw, children }: Element, depth: number): Uint8Array => {
    if (children)
      return depth > 4 ? raw : open(tag, ...children.map((child) => loose(child, depth + 1)));
    if (tag !== 4 || raw.length < 300) return raw;
    const data = octets(read(raw));
    // Pieces of 100 bytes, and pieces inside a piece
    const cut = Array.from({ length: Math.ceil(data.length / 100) }, (_, i) =>
      write(4, data.subarray(i * 100, i * 100 + 100)),
    );
    return open(0x24, open(0x24, ...cut.slice(0, 2)), ...cut.slice(2));
  };
  for (const options of [[], ["-legacy"]]) {
    const bytes = make(options);
    const { keys, certificates } = await expectOk(Pkcs12.parse(bytes, PASSWORD));
    const ber = loose(read(bytes), 0);
    expect(() => read(ber)).toThrow();
    expect(await expectOk(Pkcs12.parse(ber, PASSWORD))).toEqual({ keys, certificates });
    // The length of a certificate stays strict.
    for (let i = 0; i < 40; i++)
      await expectError(Pkcs12.parse(ber.slice(0, ber.length - 1 - i), PASSWORD), "InvalidPkcs12");
  }
});

it("never throws on broken contents, even behind a right password", async () => {
  let seed = 7;
  const random = (n: number) => (seed = (seed * 1103515245 + 12345) & 0x7fffffff) % n;
  const seen: Record<string, number> = {};
  for (const options of [
    ["-keypbe", "NONE", "-certpbe", "NONE"],
    ["-iter", "1"],
    ["-legacy", "-iter", "1"],
  ]) {
    const bytes = make(options);
    const contents = octets(sequence(sequence(read(bytes), 3)[1]!, 2)[1]!.children![0]!);
    for (let i = 0; i < 500; i++) {
      const broken = contents.slice();
      const at = random(random(2) ? 200 : broken.length);
      broken[at] = random(2) ? broken[at]! ^ (1 << random(8)) : random(256);
      const tag = (await Pkcs12.parse(sealed(broken, { password: PASSWORD }), PASSWORD)).match({
        Ok: () => "Ok",
        InvalidPkcs12: (e) => e._tag,
        UnsupportedAlgorithm: (e) => e._tag,
        WrongPassword: (e) => e._tag,
        CryptoError: (e) => e._tag,
      });
      seen[tag] = (seen[tag] ?? 0) + 1;
    }
  }
  expect(Object.keys(seen).sort()).toEqual([
    "InvalidPkcs12",
    "Ok",
    "UnsupportedAlgorithm",
    "WrongPassword",
  ]);
}, 60_000);

it("clears the keys it had read when it fails later", async () => {
  const fill = vi.spyOn(Uint8Array.prototype, "fill");
  const key = pkcs8("rsa.key");
  await expectError(Pkcs12.parse(sealed(safe(bag(1, key), write(5))), "x"), "InvalidPkcs12");
  expect(fill.mock.contexts.some((bytes) => (bytes as Uint8Array).length === key.length)).toBe(
    true,
  );
  fill.mockRestore();
});
