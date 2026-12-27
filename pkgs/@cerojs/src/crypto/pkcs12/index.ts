/**
 * Open `.p12` and `.pfx` files, which hold a private key and its certificates behind a password.
 *
 * It is what a certificate authority gives you to sign documents with, and Web Crypto cannot open one. This
 * reads what current programs write, with AES, and old files with 3DES or RC2, which are here only to decrypt.
 *
 * How much work a file can ask for is limited, so you can open those that users upload.
 *
 * @example
 * ```ts
 * import { KeyFormat, Signature } from "cerojs/crypto";
 * import { Pkcs12 } from "cerojs/crypto/pkcs12";
 *
 * const { keys, certificates } = yield* Pkcs12.parse(file, password); // WrongPassword, InvalidPkcs12, UnsupportedAlgorithm
 *
 * const algorithm = { name: "RSASSA-PKCS1-v1_5", hash: "SHA-256" };
 * const key = yield* KeyFormat.decode(keys[0].pkcs8, "pkcs8", { algorithm, usages: ["sign"] });
 * keys[0].pkcs8.fill(0);
 * yield* Signature.sign(document, key);
 * ```
 * @module
 */

export * as Pkcs12 from "./pkcs12.ts";
export { InvalidPkcs12, WrongPassword } from "./errors.ts";
