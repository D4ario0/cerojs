/**
 * Read X.509 certificates: names, dates, key and extensions. And check who issued one.
 *
 * They are behind HTTPS, and also behind signed invoices and documents, where your code has to look inside:
 * whose it is, until when, and which key it has.
 *
 * `parse` only tells you what a certificate says, and anyone can write one with any name in it. `verify`
 * checks one step: that a certificate was issued by another. To trust it, that other has to be one you already
 * trust, and you still have to check the dates.
 *
 * It runs the same code on every platform. In Node 26.14 or later, `{ native: true }` reads the fields with
 * `X509Certificate`, with the same rules and the same result, if you want to compare.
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
