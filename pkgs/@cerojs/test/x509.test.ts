import { execFileSync } from "node:child_process";
import { X509Certificate } from "node:crypto";
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { rootCertificates } from "node:tls";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterAll, beforeAll, describe, expect, it, vi } from "vite-plus/test";
import type { Result } from "cerojs";
import { KeyFormat, Signature } from "cerojs/crypto";
import { X509, type InvalidCertificate } from "cerojs/crypto/x509";
import { expectError, expectOk } from "cerojs/testing";
import { nativeX509, type NativeX509 } from "../src/crypto/x509/native.ts";
import { parseWith } from "../src/crypto/x509/parse.ts";

const hasNative = "extensions" in X509Certificate.prototype;
const ways: [string, NativeX509 | undefined][] = [
  ["TypeScript", undefined],
  ...(hasNative
    ? [["Node", X509Certificate as unknown as NativeX509] as [string, NativeX509]]
    : []),
];
const derOf = (pem: string) => new Uint8Array(new X509Certificate(pem).raw);

it("uses Node's X509Certificate only when it has every field", () => {
  expect(nativeX509()).toBe(hasNative ? X509Certificate : undefined);
});

it("uses it only with native: true, with the same result", () => {
  const getBuiltinModule = vi.spyOn(process, "getBuiltinModule");
  const ours = expectOk(X509.parse(rootCertificates[0]!));
  expect(getBuiltinModule).not.toHaveBeenCalled();
  expect(expectOk(X509.parse(rootCertificates[0]!, { native: false }))).toEqual(ours);
  expect(getBuiltinModule).not.toHaveBeenCalled();
  expect(expectOk(X509.parse(rootCertificates[0]!, { native: true }))).toEqual(ours);
  expect(getBuiltinModule).toHaveBeenCalled();
  getBuiltinModule.mockRestore();
});

const config = `
[ca]
basicConstraints = critical, CA:true, pathlen:1
keyUsage = critical, keyCertSign, cRLSign
subjectKeyIdentifier = hash
nameConstraints = critical, permitted;DNS:.example.com, permitted;IP:10.0.0.0/255.0.0.0, permitted;IP:2001:db8::/ffff:ffff::, excluded;email:bad.example.com
certificatePolicies = 2.23.140.1.2.1
[leaf]
basicConstraints = critical, CA:false
keyUsage = critical, digitalSignature, keyEncipherment
extendedKeyUsage = serverAuth, clientAuth
authorityKeyIdentifier = keyid, issuer:always
subjectAltName = @names
issuerAltName = URI:https://ca.example.com
crlDistributionPoints = URI:http://crl.example.com/ca.crl
authorityInfoAccess = OCSP;URI:http://ocsp.example.com, caIssuers;URI:http://ca.example.com/ca.der
certificatePolicies = @policy
1.2.3.4 = critical, DER:0500
[names]
DNS.1 = www.example.com
IP.1 = 10.1.2.3
IP.2 = 2001:db8:0:0:1:0:0:1
email.1 = admin@example.com
URI.1 = https://www.example.com/
dirName.1 = directory
otherName.1 = 1.3.6.1.4.1.311.20.2.3;UTF8:user@example.com
RID.1 = 1.2.3.4.5
[directory]
CN = Directory Name
O = Example
[policy]
policyIdentifier = 1.3.6.1.4.1.99999.1
CPS.1 = https://example.com/cps
`;

let dir = "";
const openssl = (...args: string[]) => execFileSync("openssl", args, { cwd: dir, stdio: "pipe" });
const file = (name: string) => readFileSync(join(dir, name), "utf8");

beforeAll(() => {
  dir = mkdtempSync(join(tmpdir(), "cerojs-x509-"));
  writeFileSync(join(dir, "ext.cnf"), config);
  const key = (name: string, algorithm: string, ...options: string[]) =>
    openssl(
      "genpkey",
      "-algorithm",
      algorithm,
      ...options.flatMap((option) => ["-pkeyopt", option]),
      "-out",
      `${name}.key`,
    );
  const self = (name: string, subject: string, ...options: string[]) =>
    openssl(
      "req",
      "-x509",
      "-new",
      "-utf8",
      "-key",
      `${name}.key`,
      "-days",
      "30",
      "-subj",
      subject,
      "-out",
      `${name}.pem`,
      ...options,
    );
  key("ca", "EC", "ec_paramgen_curve:P-384");
  self("ca", "/CN=Test CA/O=Modus", "-config", "ext.cnf", "-extensions", "ca");
  key("leaf", "RSA", "rsa_keygen_bits:2048");
  openssl("req", "-new", "-key", "leaf.key", "-subj", "/CN=leaf", "-out", "leaf.csr");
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
    "7",
    "-extfile",
    "ext.cnf",
    "-extensions",
    "leaf",
    "-out",
    "leaf.pem",
  );
  key("ed", "ED25519");
  self("ed", '/C=EC/O=Boletteros Pruebas, S.A./CN= #Ñandú \\+ "x" /emailAddress=a@b.ec');
  key(
    "pss",
    "RSA-PSS",
    "rsa_keygen_bits:2048",
    "rsa_pss_keygen_md:sha256",
    "rsa_pss_keygen_mgf1_md:sha256",
    "rsa_pss_keygen_saltlen:32",
  );
  self("pss", "/CN=pss");
  key("k1", "EC", "ec_paramgen_curve:secp256k1");
  self("k1", "/CN=k1");
});
afterAll(() => rmSync(dir, { recursive: true, force: true }));

describe.each(ways)("with %s", (_, native) => {
  const parse = (input: Uint8Array | string) => parseWith(native, input);

  it("agrees with Node on every root certificate", () => {
    for (const pem of rootCertificates) {
      const theirs = new X509Certificate(pem);
      const cert = expectOk(parse(pem));
      expect(cert).toEqual(expectOk(parse(derOf(pem))));
      expect(cert.serialNumber).toBe(BigInt(`0x${theirs.serialNumber}`).toString());
      expect([cert.notBefore, cert.notAfter]).toEqual([
        Date.parse(theirs.validFrom) / 1000,
        Date.parse(theirs.validTo) / 1000,
      ]);
      expect(Buffer.from(cert.spki)).toEqual(
        theirs.publicKey.export({ format: "der", type: "spki" }),
      );
      expect(cert.basicConstraints?.ca ?? false).toBe(theirs.ca);
      expect(cert.extendedKeyUsage).toEqual(theirs.keyUsage);
      expect(cert.unhandledCritical).toEqual([]);
      const jwk = theirs.publicKey.export({ format: "jwk" });
      if (cert.publicKey?.type === "RSA") {
        expect(
          [cert.publicKey.modulus, cert.publicKey.exponent].map((n) =>
            Buffer.from(n).toString("base64url"),
          ),
        ).toEqual([jwk.n, jwk.e]);
      } else {
        expect(cert.publicKey).toMatchObject({ type: "EC", curve: jwk.crv });
      }
    }
  });

  it("reads the extensions of a CA", () => {
    const ca = expectOk(parse(file("ca.pem")));
    expect(ca).toMatchObject({
      version: 3,
      subject: "O=Modus,CN=Test CA",
      basicConstraints: { ca: true, pathLength: 1 },
      keyUsage: ["keyCertSign", "cRLSign"],
      canSign: false,
      unhandledCritical: [],
      publicKey: { type: "EC", curve: "P-384" },
      policies: [{ oid: "2.23.140.1.2.1", cps: [] }],
      nameConstraints: {
        permitted: [
          { type: "dns", value: ".example.com" },
          { type: "ip", value: "10.0.0.0/8" },
          { type: "ip", value: "2001:db8::/32" },
        ],
        excluded: [{ type: "email", value: "bad.example.com" }],
      },
    });
  });

  it("reads the extensions of a leaf", () => {
    const ca = expectOk(parse(file("ca.pem")));
    const leaf = expectOk(parse(file("leaf.pem")));
    expect(leaf).toMatchObject({
      basicConstraints: { ca: false },
      keyUsage: ["digitalSignature", "keyEncipherment"],
      canSign: true,
      extendedKeyUsage: [X509.Purpose.serverAuth, X509.Purpose.clientAuth],
      issuerAltName: [{ type: "uri", value: "https://ca.example.com" }],
      authorityKeyId: {
        keyId: ca.subjectKeyId,
        serialNumber: ca.serialNumber,
        issuer: [{ type: "directory", value: ca.subject }],
      },
      crlDistributionPoints: [
        { fullName: [{ type: "uri", value: "http://crl.example.com/ca.crl" }] },
      ],
      authorityInfoAccess: {
        ocsp: ["http://ocsp.example.com"],
        caIssuers: ["http://ca.example.com/ca.der"],
      },
      policies: [{ oid: "1.3.6.1.4.1.99999.1", cps: ["https://example.com/cps"] }],
      unhandledCritical: ["1.2.3.4"],
    });
    expect(leaf.subjectAltName).toEqual([
      { type: "dns", value: "www.example.com" },
      { type: "ip", value: "10.1.2.3" },
      { type: "ip", value: "2001:db8::1:0:0:1" },
      { type: "email", value: "admin@example.com" },
      { type: "uri", value: "https://www.example.com/" },
      { type: "directory", value: "O=Example,CN=Directory Name", der: expect.any(Uint8Array) },
      {
        type: "other",
        oid: "1.3.6.1.4.1.311.20.2.3",
        value: Uint8Array.of(12, 16, ...Buffer.from("user@example.com")),
      },
      { type: "registeredId", value: "1.2.3.4.5" },
    ]);
    expect(leaf.issuerDer).toEqual(ca.subjectDer);
  });

  it("writes names as OpenSSL does in RFC 2253", () => {
    const theirs = openssl(
      "x509",
      "-in",
      "ed.pem",
      "-noout",
      "-subject",
      "-nameopt",
      "RFC2253,-esc_msb,utf8,-dump_unknown",
    )
      .toString()
      .trim()
      .replace("subject=", "");
    // We write attributes without a name in RFC 2253 by their OID, as that RFC says.
    expect(
      expectOk(parse(file("ed.pem"))).subject.replace(
        "1.2.840.113549.1.9.1=#16066140622e6563",
        "emailAddress=a@b.ec",
      ),
    ).toBe(theirs);
  });

  it("reads keys with limits, and leaves out those it does not support", () => {
    expect(expectOk(parse(file("pss.pem"))).publicKey).toMatchObject({
      type: "RSA-PSS",
      parameters: { hash: "SHA-256", mgfHash: "SHA-256", saltLength: 32 },
    });
    expect(expectOk(parse(file("ed.pem"))).publicKey).toMatchObject({ type: "Ed25519" });
    const k1 = expectOk(parse(file("k1.pem")));
    expect(k1).toMatchObject({ publicKeyAlgorithm: "1.2.840.10045.2.1" });
    expect(k1.publicKey).toBeUndefined();
  });

  it("gives what is needed to check the signature with cerojs/crypto", async () => {
    const cert = expectOk(parse(file("ed.pem")));
    const key = await expectOk(
      KeyFormat.decode(cert.spki, "spki", { algorithm: "Ed25519", usages: ["verify"] }),
    );
    expect(await Signature.verify(cert.tbs, cert.signature, key)).toBe(true);
  });

  const tlv = (tag: number, ...parts: Uint8Array[]) => {
    const body = Buffer.concat(parts);
    return Buffer.concat([
      Buffer.from(body.length < 128 ? [tag, body.length] : [tag, 0x81, body.length]),
      body,
    ]);
  };
  const seq = (...parts: Uint8Array[]) => tlv(0x30, ...parts);
  const hex = (text: string) => Buffer.from(text, "hex");
  const algorithm = seq(hex("06032b6570"));
  const name = seq(tlv(0x31, seq(hex("0603550403"), tlv(12, Buffer.from("Test, Co")))));
  const usage = (bits: string) => seq(hex("0603551d0f0101ff"), tlv(4, tlv(3, hex(bits))));
  const extensions = (...items: Uint8Array[]) => tlv(0xa3, seq(...items));
  function certificate({
    extra,
    from = "500101000000Z",
    to = "20501231235959Z",
    inner = algorithm,
    serial = "020101",
    issuer = name,
  }: {
    extra?: Uint8Array;
    from?: string;
    to?: string;
    inner?: Uint8Array;
    serial?: string;
    issuer?: Uint8Array;
  } = {}) {
    const validity = seq(tlv(23, Buffer.from(from)), tlv(24, Buffer.from(to)));
    const tbs = seq(
      ...(extra ? [hex("a003020102")] : []),
      hex(serial),
      inner,
      issuer,
      validity,
      name,
      seq(algorithm, tlv(3, Buffer.alloc(33))),
      ...(extra ? [extra] : []),
    );
    return seq(tbs, algorithm, hex("03020001"));
  }

  it("reads the two forms of a date, and version 1", () => {
    const cert = expectOk(parse(certificate()));
    expect(cert).toMatchObject({
      version: 1,
      issuer: "CN=Test\\, Co",
      notBefore: Date.UTC(1950, 0, 1) / 1000,
      notAfter: Date.UTC(2050, 11, 31, 23, 59, 59) / 1000,
      canSign: true,
    });
    expect(
      expectOk(parse(certificate({ extra: extensions(usage("0520")), from: "490101000000Z" }))),
    ).toMatchObject({
      version: 3,
      notBefore: Date.UTC(2049, 0, 1) / 1000,
      keyUsage: ["keyEncipherment"],
      canSign: false,
    });
  });

  it("refuses what breaks the rules", () => {
    const valid = certificate();
    expectOk(parse(valid));
    const bad: (Uint8Array | string)[] = [
      "",
      "-----BEGIN CERTIFICATE-----\nabc\n-----END CERTIFICATE-----",
      "-----BEGIN CERTIFICATE-----\nMIIB",
      `${rootCertificates[0]}\n${rootCertificates[0]}`,
      hex("3000"),
      certificate({ from: "230229000000Z" }),
      certificate({ from: "240229240000Z" }),
      certificate({ from: "2402290000Z" }),
      certificate({ from: "240229000000Z", to: "20240101000000Z" }),
      certificate({ inner: seq(hex("06032b6571")) }),
      certificate({ serial: "0201ff" }),
      certificate({ issuer: seq() }),
      certificate({ extra: extensions(usage("0780"), usage("0520")) }),
      certificate({ extra: extensions(usage("0000")) }),
      certificate({ extra: extensions(usage("0080")) }),
      certificate({ extra: extensions(usage("060040")) }),
      certificate({ extra: extensions(seq(hex("0603551d0f010100"), tlv(4, hex("03020780")))) }),
      certificate({ extra: extensions() }),
      certificate({ extra: hex("810108") }),
      certificate({ extra: hex("a400") }),
      Buffer.concat([valid, Buffer.of(0)]),
      Buffer.concat([hex("308200"), valid.subarray(2)]),
      ...Array.from(valid, (_, i) => valid.subarray(0, i)),
    ];
    for (const input of bad) expectError(parse(input), "InvalidCertificate");
  });

  it("stops at deep nesting and at many elements", () => {
    let deep: Uint8Array = Buffer.of(5, 0);
    for (let i = 0; i < 40; i++) deep = seq(deep);
    expect(expectError(parse(deep)).message).toContain("levels");
    const many = Buffer.concat([hex("30830249f0"), Buffer.alloc(150_000, hex("0500"))]);
    expect(expectError(parse(many)).message).toContain("elements");
  });
});

it.skipIf(!hasNative)("gives the same answer with and without Node on broken certificates", () => {
  let seed = 1;
  const random = (n: number) => (seed = (seed * 1103515245 + 12345) & 0x7fffffff) % n;
  let accepted = 0;
  const outcome = (result: Result<X509.Certificate, InvalidCertificate>) =>
    result.ok ? result.value : result.error.message;
  for (const pem of rootCertificates) {
    const der = derOf(pem);
    for (let i = 0; i < 40; i++) {
      const broken = der.slice();
      const at = random(random(4) ? Math.min(420, der.length) : der.length);
      broken[at] = random(3) ? broken[at]! ^ (1 << random(8)) : random(256);
      const [ours, theirs] = ways.map(([, native]) => outcome(parseWith(native, broken)));
      expect(theirs).toStrictEqual(ours);
      if (typeof ours !== "string") accepted++;
    }
  }
  expect(accepted).toBeGreaterThan(1000);
});
