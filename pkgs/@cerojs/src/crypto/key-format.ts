/**
 * Read and write a `CryptoKey` in the formats that other systems use.
 *
 * Keys often come as a PEM file, and Web Crypto does not read PEM. `KeyFormat` reads and writes PEM. It also
 * reads and writes `raw` bytes, `spki` for public keys, `pkcs8` for private keys, and `jwk`.
 *
 * For every format, `decode` needs the algorithm and the usages of the key. In PEM, `decode` also reads the
 * older `RSA PRIVATE KEY` block. The PEM must contain exactly one public or private key block, and `decode`
 * skips other blocks. `decode` does not read password-protected PEM or `EC PRIVATE KEY`. For certificates, use
 * `cerojs/crypto/x509`.
 *
 * @example
 * ```ts
 * import { KeyFormat } from "cerojs/crypto";
 *
 * const algorithm = { name: "RSASSA-PKCS1-v1_5", hash: "SHA-256" };
 * const key = yield* KeyFormat.decode(env.PRIVATE_KEY, "pem", { algorithm, usages: ["sign"] }); // or InvalidKey
 *
 * const keys = yield* Signature.generateKey("Ed25519", { extractable: true });
 * yield* KeyFormat.encode(keys.publicKey, "pem"); // "-----BEGIN PUBLIC KEY-----..."
 * ```
 * @module
 */

import { attempt, bytes, check, input, run } from "../_internal/crypto.ts";
import { Result, type AsyncResult } from "../result.ts";
import { write } from "./encoding/der.ts";
import * as Pem from "./encoding/pem.ts";
import { InvalidKey, type CryptoError } from "./errors.ts";
import * as WebCrypto from "./web-crypto.ts";
import type { KeyOptions } from "./web-crypto.ts";

/** The type of a key in each format. */
export interface Encoded {
  raw: Uint8Array<ArrayBuffer>;
  spki: Uint8Array<ArrayBuffer>;
  pkcs8: Uint8Array<ArrayBuffer>;
  pem: string;
  jwk: JsonWebKey;
}
/** The formats of {@link Encoded}. */
export type Format = keyof Encoded;

/** The value that `decode` takes. Byte formats also accept a view of shared memory. */
type Input<F extends Format> = Encoded[F] extends Uint8Array ? Uint8Array : Encoded[F];

/** The options of `decode`. Web Crypto cannot detect the algorithm or the use of a key, so you give them. */
export interface ImportOptions extends KeyOptions {
  readonly algorithm:
    | AlgorithmIdentifier
    | RsaHashedImportParams
    | EcKeyImportParams
    | HmacImportParams;
  /** The operations that the key can do, such as `["verify"]`. */
  readonly usages: readonly KeyUsage[];
}

/**
 * Write a key in `format`. The key must be extractable: make or read it with `extractable: true`. A generated
 * public key is always extractable. A public key from `decode` is extractable only with that option.
 *
 * Only public and private keys have a `pem` form. A key that is not extractable, or a format that does not fit
 * the key, is a `CryptoError`.
 */
export const encode = <F extends Format>(
  key: CryptoKey,
  format: F,
  provider?: Crypto,
): AsyncResult<Encoded[F], CryptoError> =>
  encodeAny(key, format, provider) as AsyncResult<Encoded[F], CryptoError>;

const encodeAny = (
  key: CryptoKey,
  format: Format,
  provider: Crypto | undefined,
): AsyncResult<Encoded[Format], CryptoError> =>
  Result.gen(async function* () {
    const operation = "KeyFormat.encode";
    yield* check(key.extractable, operation, "a key made with extractable: true");
    const { subtle } = yield* WebCrypto.get(provider);
    if (format === "jwk") return yield* run(operation, () => subtle.exportKey("jwk", key));
    if (format !== "pem") return bytes(yield* run(operation, () => subtle.exportKey(format, key)));
    yield* check(key.type !== "secret", operation, "a public or private key for pem");
    const [label, form] =
      key.type === "public"
        ? (["PUBLIC KEY", "spki"] as const)
        : (["PRIVATE KEY", "pkcs8"] as const);
    const der = bytes(yield* run(operation, () => subtle.exportKey(form, key)));
    return Pem.encode({ label, der });
  });

// PrivateKeyInfo of PKCS#8: version 0, then the algorithm rsaEncryption with NULL parameters.
const RSA_HEADER = [
  0x02, 0x01, 0x00, 0x30, 0x0d, 0x06, 0x09, 0x2a, 0x86, 0x48, 0x86, 0xf7, 0x0d, 0x01, 0x01, 0x01,
  0x05, 0x00,
];

function parsePem(
  text: string,
): Result<{ format: "spki" | "pkcs8"; data: Uint8Array }, InvalidKey> {
  return Pem.decode(text, ["PUBLIC KEY", "PRIVATE KEY", "RSA PRIVATE KEY"])
    .map(({ label, der }) => {
      if (label === "PUBLIC KEY") return { format: "spki" as const, data: der };
      // Web Crypto does not read PKCS#1, the older format, which is what PKCS#8 holds for RSA.
      return {
        format: "pkcs8" as const,
        data:
          label === "PRIVATE KEY"
            ? der
            : write(0x30, Uint8Array.from(RSA_HEADER), write(0x04, der)),
      };
    })
    .mapError((message) => InvalidKey.make({ message }));
}

/**
 * Read a key. You cannot export the key again unless you pass `extractable: true`.
 *
 * Bad bytes, or a key for another algorithm, are an `InvalidKey`. Wrong `usages` are an `InvalidKey` for `pem`
 * and `jwk`, and a `CryptoError` for the other formats.
 */
export function decode<F extends Format>(
  value: Input<NoInfer<F>>,
  format: F,
  options: ImportOptions,
) {
  return decodeAny(value, format, options);
}

const decodeAny = /* @__PURE__ */ Result.fn("KeyFormat.decode")(async function* (
  value: string | Uint8Array | JsonWebKey,
  format: Format,
  { algorithm, usages, extractable = false, provider }: ImportOptions,
) {
  const { subtle } = yield* WebCrypto.get(provider);
  const pem = format === "pem" ? yield* parsePem(value as string) : undefined;
  return yield* attempt(
    this.name,
    async () =>
      format === "jwk"
        ? subtle.importKey("jwk", value as JsonWebKey, algorithm, extractable, [...usages])
        : subtle.importKey(
            pem?.format ?? (format as "raw" | "spki" | "pkcs8"),
            input(pem?.data ?? (value as Uint8Array)),
            algorithm,
            extractable,
            [...usages],
          ),
    (name, cause) =>
      // A public key where a private one was expected is a SyntaxError: its usages do not fit. Only these
      // two formats say which one they hold, so for the rest wrong usages are a CryptoError.
      name === "DataError" ||
      (name === "SyntaxError" && (format === "jwk" || format === "pem")) ||
      (name === "TypeError" && format === "jwk")
        ? InvalidKey.make({
            message: `Not a valid ${format} key for this algorithm and usages`,
            cause,
          })
        : undefined,
  );
});
