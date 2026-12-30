/**
 * Open `.p12` and `.pfx` files, which hold a private key and its certificates, protected by a password.
 *
 * A certificate authority gives you such a file to sign documents with, and Web Crypto cannot open it. `Pkcs12`
 * reads files that current programs write, encrypted with AES. It also reads old files that use 3DES or RC2,
 * which cerojs implements only to decrypt.
 *
 * `Pkcs12.parse` limits how much work a file can require, so you can open files that users upload.
 *
 * @example
 * ```ts
 * import { KeyFormat, Signature } from "cerojs/crypto";
 * import { Pkcs12 } from "cerojs/crypto/pkcs12";
 *
 * const { keys, certificates } = yield* Pkcs12.parse(file, password); // WrongPassword, InvalidPkcs12, UnsupportedAlgorithm
 *
 * const algorithm = { name: "RSASSA-PKCS1-v1_5", hash: "SHA-256" };
 * const key = yield* KeyFormat.decode(keys[0]!.pkcs8, "pkcs8", { algorithm, usages: ["sign"] });
 * keys[0]!.pkcs8.fill(0);
 * yield* Signature.sign(document, key);
 * ```
 * @module
 */

export * as Pkcs12 from "./pkcs12.ts";
export { InvalidPkcs12, WrongPassword } from "./errors.ts";
