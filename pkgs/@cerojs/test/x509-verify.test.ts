import { execFileSync } from "node:child_process";
import { X509Certificate } from "node:crypto";
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { rootCertificates } from "node:tls";
import { afterAll, beforeAll, expect, it } from "vite-plus/test";
import { X509 } from "cerojs/crypto/x509";
import { expectError, expectOk } from "cerojs/testing";

let dir = "";
const openssl = (...args: string[]) => execFileSync("openssl", args, { cwd: dir, stdio: "pipe" });
const read = (name: string) => expectOk(X509.parse(readFileSync(join(dir, `${name}.pem`), "utf8")));
const node = (name: string) => new X509Certificate(readFileSync(join(dir, `${name}.pem`)));

const keys: Record<string, string[]> = {
  rsa: ["RSA", "rsa_keygen_bits:2048"],
  p256: ["EC", "ec_paramgen_curve:P-256"],
  p384: ["EC", "ec_paramgen_curve:P-384"],
  p521: ["EC", "ec_paramgen_curve:P-521"],
  ed: ["ED25519"],
  k1: ["EC", "ec_paramgen_curve:secp256k1"],
  pss: [
    "RSA-PSS",
    "rsa_keygen_bits:2048",
    "rsa_pss_keygen_md:sha256",
    "rsa_pss_keygen_mgf1_md:sha256",
    "rsa_pss_keygen_saltlen:32",
  ],
};
const config = `
[ca]
basicConstraints=critical,CA:true
keyUsage=critical,keyCertSign,cRLSign
[ca-any]
basicConstraints=critical,CA:true
[ca-crl]
basicConstraints=critical,CA:true
keyUsage=critical,cRLSign
[leaf]
basicConstraints=CA:false
keyUsage=critical,digitalSignature
[no-constraints]
keyUsage=critical,keyCertSign
`;

/** Issue `name` with the key and the name of `issuer`. */
function issue(
  name: string,
  issuer: string,
  { extensions = "leaf", options = ["-sha256"], subject = `/CN=${name}` } = {},
): void {
  openssl("req", "-new", "-key", "leaf.key", "-subj", subject, "-out", "x.csr");
  openssl(
    "x509",
    "-req",
    "-in",
    "x.csr",
    "-CA",
    `${issuer}.pem`,
    "-CAkey",
    `${keyOf[issuer] ?? issuer}.key`,
    "-days",
    "9",
    "-extfile",
    "x.cnf",
    "-extensions",
    extensions,
    "-out",
    `${name}.pem`,
    ...options,
  );
}
const keyOf: Record<string, string> = {};

beforeAll(() => {
  dir = mkdtempSync(join(tmpdir(), "cerojs-verify-"));
  writeFileSync(join(dir, "x.cnf"), config);
  for (const [name, [algorithm, ...options]] of Object.entries({ ...keys, leaf: keys.p256! })) {
    openssl(
      "genpkey",
      "-algorithm",
      algorithm!,
      ...options.flatMap((option) => ["-pkeyopt", option]),
      "-out",
      `${name}.key`,
    );
    if (name !== "leaf")
      openssl(
        "req",
        "-x509",
        "-new",
        "-key",
        `${name}.key`,
        "-subj",
        `/CN=${name}`,
        "-days",
        "30",
        "-config",
        "x.cnf",
        "-extensions",
        "ca",
        "-out",
        `${name}.pem`,
      );
  }
});
afterAll(() => rmSync(dir, { recursive: true, force: true }));

it.each([
  ["rsa", "-sha256"],
  ["rsa", "-sha384"],
  ["rsa", "-sha512"],
  ["p256", "-sha256"],
  ["p384", "-sha384"],
  ["p521", "-sha512"],
  ["ed"],
  // Curves with the hash of another
  ["p384", "-sha256"],
  ["p256", "-sha512"],
  ["p521", "-sha256"],
  ["rsa", "-sha256", "-sigopt", "rsa_padding_mode:pss", "-sigopt", "rsa_pss_saltlen:32"],
  ["rsa", "-sha512", "-sigopt", "rsa_padding_mode:pss", "-sigopt", "rsa_pss_saltlen:20"],
  ["pss", "-sha256"],
])("accepts what %s signs with %s %s %s, and nothing else", async (issuer, ...options) => {
  issue("signed", issuer, { options });
  const [certificate, ca] = [read("signed"), read(issuer)];
  expect(node("signed").verify(node(issuer).publicKey)).toBe(true);
  expect(await expectOk(X509.verify(certificate, ca))).toBe(true);
  expect(await expectOk(X509.verify(ca, ca))).toBe(true);
  const flip = (bytes: Uint8Array, at: number) =>
    bytes.map((byte, i) => (i === at ? byte ^ 1 : byte));
  for (const at of [0, 40, certificate.tbs.length - 1])
    expect(
      await expectOk(X509.verify({ ...certificate, tbs: flip(certificate.tbs, at) }, ca)),
    ).toBe(false);
  for (let at = 0; at < certificate.signature.length; at++)
    expect(
      await expectOk(
        X509.verify({ ...certificate, signature: flip(certificate.signature, at) }, ca),
      ),
    ).toBe(false);
  for (const signature of [new Uint8Array(), new Uint8Array(63), certificate.signature.slice(1)])
    expect(await expectOk(X509.verify({ ...certificate, signature }, ca))).toBe(false);
  // Another key, with the right name
  for (const other of ["rsa", "p256", "p384", "ed"]) {
    if (other === issuer) continue;
    expect(
      await expectOk(X509.verify(certificate, { ...read(other), subjectDer: ca.subjectDer })),
    ).toBe(false);
  }
});

it("needs an issuer that may issue", async () => {
  const issuedBy = async (extensions: string) => {
    issue("middle", "rsa", { extensions });
    keyOf.middle = "leaf";
    issue("end", "middle");
    expect(node("end").verify(node("middle").publicKey)).toBe(true);
    return expectOk(X509.verify(read("end"), read("middle")));
  };
  expect(await issuedBy("ca")).toBe(true);
  expect(await issuedBy("ca-any")).toBe(true);
  // Anyone has an ordinary certificate: it must not be able to issue more.
  for (const extensions of ["leaf", "no-constraints", "ca-crl"])
    expect(await issuedBy(extensions)).toBe(false);
});

it("needs the name of the issuer", async () => {
  issue("signed", "rsa");
  // The same key, under another name
  openssl(
    "req",
    "-x509",
    "-new",
    "-key",
    "rsa.key",
    "-subj",
    "/CN=other",
    "-days",
    "30",
    "-config",
    "x.cnf",
    "-extensions",
    "ca",
    "-out",
    "renamed.pem",
  );
  expect(await expectOk(X509.verify(read("signed"), read("renamed")))).toBe(false);
});

it("accepts an ordinary certificate that signed itself, but only for itself", async () => {
  openssl(
    "req",
    "-x509",
    "-new",
    "-key",
    "leaf.key",
    "-subj",
    "/CN=self",
    "-days",
    "30",
    "-config",
    "x.cnf",
    "-extensions",
    "leaf",
    "-out",
    "self.pem",
  );
  expect(await expectOk(X509.verify(read("self"), read("self")))).toBe(true);
  keyOf.self = "leaf";
  issue("copy", "self", { subject: "/CN=self" });
  expect(await expectOk(X509.verify(read("copy"), read("self")))).toBe(false);
});

it("names what it does not support", async () => {
  issue("signed", "k1");
  expect(
    (await expectError(X509.verify(read("signed"), read("k1")), "UnsupportedAlgorithm")).oid,
  ).toBe("1.2.840.10045.2.1");
  issue("signed", "p256", { options: ["-sha3-256"] });
  expect(
    (await expectError(X509.verify(read("signed"), read("p256")), "UnsupportedAlgorithm")).oid,
  ).toBe("2.16.840.1.101.3.4.3.10");
  issue("signed", "rsa");
  for (const signatureParameters of [undefined, Uint8Array.of(0x30, 0), Uint8Array.of(1, 2, 3)]) {
    const { signatureParameters: _, ...rest } = read("signed");
    const odd = {
      ...rest,
      signatureAlgorithm: "1.2.840.113549.1.1.10",
      ...(signatureParameters && { signatureParameters }),
    };
    await expectError(X509.verify(odd, read("rsa")), "UnsupportedAlgorithm");
  }
});

it("agrees with Node on every root, and refuses SHA-1 unless told", async () => {
  let old = 0;
  for (const pem of rootCertificates) {
    const [cert, theirs] = [expectOk(X509.parse(pem)), new X509Certificate(pem)];
    expect(await expectOk(X509.verify(cert, cert, { allowSha1: true }))).toBe(
      theirs.verify(theirs.publicKey),
    );
    if (cert.signatureAlgorithm !== "1.2.840.113549.1.1.5") continue;
    old++;
    await expectError(X509.verify(cert, cert), "UnsupportedAlgorithm");
  }
  expect(old).toBeGreaterThan(0);
});
