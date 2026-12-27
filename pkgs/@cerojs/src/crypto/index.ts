/**
 * Hash, sign, encrypt and make keys and ids with the Web Crypto of the platform, one module for each job.
 *
 * Web Crypto is in every runtime and has the right algorithms, but it is hard to use. A signature starts with
 * `importKey`, which takes five arguments, and what goes in them depends on the algorithm and the format. Few
 * of its mistakes tell you what they were. So here the mathematics is that of the platform, and only the way
 * to ask for it is ours. We did not invent that either. Three libraries shaped it:
 *
 * | From | What we took |
 * | --- | --- |
 * | [Effect](https://effect.website/docs/v4/api/effect/crypto/Aead) | The modules and their names: `Aead`, `Mac`, `Kdf`, `KeyFormat` and most of the others are the same in both. And failures with a name, such as `InvalidKey` and `DecryptionFailed`. Here they are plain functions, with no layer to provide |
 * | [Go](https://pkg.go.dev/crypto) | Few options and safe defaults. `SecureRandom.text()` is its [`rand.Text`](https://pkg.go.dev/crypto/rand#Text), which takes no length, so nobody can ask for a weak one. `additionalData` is the name in its [`cipher.AEAD`](https://pkg.go.dev/crypto/cipher#AEAD) |
 * | [Node.js](https://nodejs.org/api/crypto.html) | What a server needs besides encrypting: keys in PEM, DER and JWK, HKDF and PBKDF2, key agreement and X.509 certificates. Here they run on Workers and in the browser too |
 *
 * It is isomorphic: the same code runs in Node, Bun, Deno, Workers and the browser. What every platform has,
 * the platform does. What only some have, or none, is TypeScript. For algorithms that is
 * [noble](https://paulmillr.com/noble/), by Paul Miller, included as he publishes it: today, `Sha3` and `ChaCha20`. The readers
 * of certificates (`cerojs/crypto/x509`) and of `.p12` files (`cerojs/crypto/pkcs12`) are ours, with the old
 * ciphers that those need.
 * Where there are two ways, `native` chooses, and the tests check that both give the same.
 *
 * Its answers were checked against 2,108 cases of [Project Wycheproof](https://github.com/C2SP/wycheproof),
 * which collects known attacks, in Node and in workerd.
 *
 * What can fail returns a `Result`. A key for another algorithm, a length that makes no sense, and a platform
 * without Web Crypto are a `CryptoError`. A key you read, and data to decrypt or unwrap, have errors of their own.
 *
 * `verify` of `Mac` and `Signature` is a plain boolean, and `false` for all of those too. A `Result` is an object,
 * so `if (await verify(...))` would let everything in.
 *
 * | To | Use |
 * | --- | --- |
 * | Identify content | `Hash`, or `Sha3` when a protocol asks for it |
 * | Check a webhook or a cookie, with a shared key | `Mac` |
 * | Sign, for others to verify | `Signature` |
 * | Encrypt | `Aead`. When a protocol asks for it, `ChaCha20`, or `Cipher` for CBC and CTR |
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
