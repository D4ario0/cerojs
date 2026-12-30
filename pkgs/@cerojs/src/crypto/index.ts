/**
 * Hash, sign, encrypt, and make keys and ids. There is one module for each of these jobs.
 *
 * Web Crypto is in every runtime and has the right algorithms, but it is hard to use. To sign, you first call
 * `importKey`, which takes five arguments. Their values depend on the algorithm and on the key format. When a
 * call fails, the error often does not say why. These modules give you a shorter API and named errors. Where
 * Web Crypto has the algorithm, Web Crypto does the mathematics. Three libraries shaped the API:
 *
 * | From | What we took |
 * | --- | --- |
 * | [Effect](https://effect.website/docs/v4/api/effect/crypto/Aead) | The modules and their names: `Aead`, `Mac`, `Kdf`, `KeyFormat` and most of the others are the same in both. And failures with a name, such as `InvalidKey` and `DecryptionFailed`. Here they are plain functions, with no layer to provide |
 * | [Go](https://pkg.go.dev/crypto) | Few options and safe defaults. `SecureRandom.text()` is its [`rand.Text`](https://pkg.go.dev/crypto/rand#Text), which takes no length, so nobody can ask for a weak one. `additionalData` is the name in its [`cipher.AEAD`](https://pkg.go.dev/crypto/cipher#AEAD) |
 * | [Node.js](https://nodejs.org/api/crypto.html) | What a server needs besides encrypting: keys in PEM, DER and JWK, HKDF and PBKDF2, key agreement and X.509 certificates. Here they run on Workers and in the browser too |
 *
 * These modules run in Node, Bun, Deno, Workers and the browser. Some of the code is not the platform's:
 *
 * - `Sha3` and `ChaCha20` include the TypeScript code of [noble](https://paulmillr.com/noble/), by Paul Miller,
 *   unchanged. They use it when the platform does not have the algorithm.
 * - cerojs has its own TypeScript readers for certificates (`cerojs/crypto/x509`) and for `.p12` files
 *   (`cerojs/crypto/pkcs12`). It also has its own code for the old ciphers that those files use.
 *
 * `Sha3.digest`, `ChaCha20`, `Pkcs12.parse` and `X509.parse` take a boolean option, `native`. With `true`, they
 * use the implementation of the platform where it can do the job, and TypeScript elsewhere. With `false`, they
 * do not use that implementation. The default is `true` for `Sha3.digest` and `ChaCha20`, and `false` for
 * `X509.parse`. Without `native`, `Pkcs12.parse` uses the platform for 3DES and TypeScript for SHA. The tests
 * check that both values give the same result.
 *
 * We tested these modules against 2,108 cases of [Project Wycheproof](https://github.com/C2SP/wycheproof), a
 * collection of known attacks. The tests ran in Node and in workerd.
 *
 * A function that can fail returns a `Result`:
 *
 * | The problem | The error |
 * | --- | --- |
 * | A key for another algorithm, an argument out of range, or a platform that cannot do the operation | `CryptoError` |
 * | A key that you read is not valid | `InvalidKey` |
 * | The data does not decrypt | `DecryptionFailed` |
 * | A wrapped key does not unwrap | `UnwrapFailed` |
 * | A certificate or a `.p12` file uses an unsupported algorithm | `UnsupportedAlgorithm` |
 *
 * `Mac.verify` and `Signature.verify` return a boolean, not a `Result`. They return `false` for a wrong signature,
 * and also when they cannot do the check. A `Result` is an object, so `if (await verify(...))` would always pass.
 *
 * | To | Use |
 * | --- | --- |
 * | Identify content | `Hash`. If a protocol requires SHA-3, `Sha3` |
 * | Check a webhook or a cookie, with a shared key | `Mac` |
 * | Sign, for others to verify | `Signature` |
 * | Encrypt | `Aead`. If a protocol requires ChaCha20, `ChaCha20`. If it requires CBC or CTR, `Cipher` |
 * | Get keys from a secret or a password | `Kdf` |
 * | Read, write, exchange and wrap keys | `KeyFormat`, `KeyAgreement`, `KeyWrap` |
 * | Make tokens and ids | `SecureRandom` |
 * @module
 */

export * as Aead from "./aead.ts";
export * as ChaCha20 from "./chacha20.ts";
export * as Cipher from "./cipher.ts";
export * as Hash from "./hash.ts";
export * as Kdf from "./kdf.ts";
export * as KeyAgreement from "./key-agreement.ts";
export * as KeyFormat from "./key-format.ts";
export * as KeyWrap from "./key-wrap.ts";
export * as Mac from "./mac.ts";
export * as SecureRandom from "./secure-random.ts";
export * as Sha3 from "./sha3.ts";
export * as Signature from "./signature.ts";
export * as WebCrypto from "./web-crypto.ts";
export {
  CryptoError,
  DecryptionFailed,
  InvalidKey,
  UnsupportedAlgorithm,
  UnwrapFailed,
} from "./errors.ts";
