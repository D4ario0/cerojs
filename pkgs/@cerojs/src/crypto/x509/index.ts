/**
 * Read X.509 certificates (names, dates, key and extensions), and check who issued a certificate.
 *
 * HTTPS, signed invoices and signed documents use certificates. For signed invoices and documents, your code
 * must read the owner, the validity dates and the key of the certificate.
 *
 * `parse` only reports what a certificate says, and anyone can write a certificate with any name. `verify`
 * checks one step: that one certificate issued another. To trust a certificate, you must already trust its
 * issuer, and you must still check the dates of both.
 *
 * `parse` runs the same TypeScript code on every platform by default. The boolean option `native` is `false` by
 * default. With `true`, Node 26.14 or later reads the fields with `X509Certificate`, with the same rules and
 * the same result.
 *
 * @example
 * ```ts
 * import { KeyFormat } from "cerojs/crypto";
 * import { X509 } from "cerojs/crypto/x509";
 *
 * const cert = yield* X509.parse(pem); // InvalidCertificate
 * cert.subject; // "CN=Ada,O=Example,C=EC"
 * cert.canSign && cert.notAfter > Date.now() / 1000;
 *
 * const issued = yield* X509.verify(cert, ourCa); // boolean, or UnsupportedAlgorithm
 *
 * const algorithm = { name: "RSASSA-PKCS1-v1_5", hash: "SHA-256" };
 * const key = yield* KeyFormat.decode(cert.spki, "spki", { algorithm, usages: ["verify"] });
 * ```
 * @module
 */

export * as X509 from "./x509.ts";
export { InvalidCertificate } from "./parse.ts";
