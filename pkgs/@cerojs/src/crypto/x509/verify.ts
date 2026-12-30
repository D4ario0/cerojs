import { fitsKey, input, run } from "../../_internal/crypto.ts";
import * as Base64 from "../../encoding/base64.ts";
import { equals } from "../../encoding/bytes.ts";
import { Result } from "../../result.ts";
import { Malformed, read, sequence, unsigned } from "../encoding/der.ts";
import { UnsupportedAlgorithm } from "../errors.ts";
import * as WebCrypto from "../web-crypto.ts";
import { pss } from "./public-key.ts";
import type { Certificate, HashName, PublicKey } from "./types.ts";

/** The options of `verify`. */
export interface VerifyOptions {
  /**
   * With `true`, accept RSA signatures with SHA-1, which can be forged. Use it only to inspect old
   * certificates. `false` by default.
   */
  readonly allowSha1?: boolean;
  /** Use this instead of `globalThis.crypto`. */
  readonly provider?: Crypto;
}

type Scheme =
  | { readonly name: "RSASSA-PKCS1-v1_5" | "ECDSA"; readonly hash: HashName }
  | { readonly name: "RSA-PSS"; readonly hash: HashName; readonly saltLength: number }
  | { readonly name: "Ed25519" };

const SCHEMES: Record<string, Scheme> = {
  "1.2.840.113549.1.1.5": { name: "RSASSA-PKCS1-v1_5", hash: "SHA-1" },
  "1.2.840.113549.1.1.11": { name: "RSASSA-PKCS1-v1_5", hash: "SHA-256" },
  "1.2.840.113549.1.1.12": { name: "RSASSA-PKCS1-v1_5", hash: "SHA-384" },
  "1.2.840.113549.1.1.13": { name: "RSASSA-PKCS1-v1_5", hash: "SHA-512" },
  "1.2.840.10045.4.3.2": { name: "ECDSA", hash: "SHA-256" },
  "1.2.840.10045.4.3.3": { name: "ECDSA", hash: "SHA-384" },
  "1.2.840.10045.4.3.4": { name: "ECDSA", hash: "SHA-512" },
  "1.3.101.112": { name: "Ed25519" },
};
const RSA_PSS = "1.2.840.113549.1.1.10";
const SIZES = { "P-256": 32, "P-384": 48, "P-521": 66 };

/** The signature scheme of a certificate, or `undefined` if it is not supported. */
function schemeOf({ signatureAlgorithm, signatureParameters }: Certificate): Scheme | undefined {
  if (signatureAlgorithm !== RSA_PSS)
    return Object.hasOwn(SCHEMES, signatureAlgorithm) ? SCHEMES[signatureAlgorithm] : undefined;
  const parameters = signatureParameters && orUndefined(() => pss(read(signatureParameters)));
  // Web Crypto only has one hash for both.
  return parameters && parameters.hash === parameters.mgfHash
    ? { name: "RSA-PSS", hash: parameters.hash, saltLength: parameters.saltLength }
    : undefined;
}

/** The result of `make`, or `undefined` if the DER reader rejects the bytes. */
function orUndefined<T>(make: () => T): T | undefined {
  const result = Result.try(make);
  return result.ok ? result.value : undefined;
}

/** An ECDSA signature as Web Crypto wants it: two numbers of a fixed size, and not DER. */
function rawEcdsa(signature: Uint8Array, size: number): Uint8Array | undefined {
  return orUndefined(() => {
    const out = new Uint8Array(size * 2);
    for (const [i, element] of sequence(read(signature), 2).entries()) {
      const number = unsigned(element);
      if (number.length > size) return undefined;
      out.set(number, size * (i + 1) - number.length);
    }
    return out;
  });
}

/** Whether `key` can make a signature of `scheme`. An RSA-PSS key can limit the hash and the salt length. */
function canMake(key: PublicKey, scheme: Scheme): boolean {
  switch (scheme.name) {
    case "Ed25519":
      return key.type === "Ed25519";
    case "ECDSA":
      return key.type === "EC";
    case "RSASSA-PKCS1-v1_5":
      return key.type === "RSA";
    case "RSA-PSS": {
      if (key.type === "RSA") return true;
      if (key.type !== "RSA-PSS") return false;
      const limits = key.parameters;
      return (
        !limits ||
        (limits.hash === scheme.hash &&
          limits.mgfHash === scheme.hash &&
          scheme.saltLength >= limits.saltLength)
      );
    }
  }
}

function importKey(
  subtle: SubtleCrypto,
  key: PublicKey,
  spki: Uint8Array,
  scheme: Scheme,
): Promise<CryptoKey> {
  // Not from its DER, since Web Crypto refuses a key marked as only for RSA-PSS.
  if (key.type === "RSA" || key.type === "RSA-PSS") {
    const jwk = { kty: "RSA", n: Base64.encodeUrl(key.modulus), e: Base64.encodeUrl(key.exponent) };
    return subtle.importKey("jwk", jwk, scheme, false, ["verify"]);
  }
  const algorithm = key.type === "EC" ? { name: scheme.name, namedCurve: key.curve } : scheme;
  return subtle.importKey("spki", input(spki), algorithm, false, ["verify"]);
}

/**
 * Whether the certificate can issue other certificates. It must be a CA, and its KeyUsage, if present, must
 * include `keyCertSign`.
 */
const isIssuer = ({ basicConstraints, keyUsage }: Certificate): boolean =>
  basicConstraints?.ca === true && (!keyUsage || keyUsage.includes("keyCertSign"));

/**
 * Whether `issuer` issued `certificate`. It returns `true` only when all of these are true:
 *
 * - The issuer name of `certificate` equals the subject name of `issuer`.
 * - `issuer` is a CA that can sign certificates, or is the same certificate as `certificate`.
 * - The signature of `certificate` is valid for the key of `issuer`.
 *
 * `verify` does not check trust, dates, revocation, name constraints, path length or `unhandledCritical`. A
 * version 1 CA does not mark itself as a CA, so `verify` returns `false` when it issued another certificate.
 *
 * An unsupported algorithm or key, or SHA-1 without `allowSha1`, is an `UnsupportedAlgorithm`. A platform
 * without Web Crypto is a `CryptoError`. Check the boolean value, not only `ok`.
 *
 * @example
 * ```ts
 * import { X509 } from "cerojs/crypto/x509";
 *
 * const now = Date.now() / 1000;
 * const current = [cert, ourCa].every((c) => c.notBefore <= now && now <= c.notAfter);
 * const trusted = current && (yield* X509.verify(cert, ourCa));
 * ```
 */
export const verify = /* @__PURE__ */ Result.fn("X509.verify")(async function* (
  certificate: Certificate,
  issuer: Certificate,
  { allowSha1 = false, provider }: VerifyOptions = {},
) {
  if (!equals(certificate.issuerDer, issuer.subjectDer)) return false;
  if (!isIssuer(issuer) && !equals(certificate.der, issuer.der)) return false;

  const scheme = schemeOf(certificate);
  const unsupported = (oid: string, message: string) => UnsupportedAlgorithm.make({ oid, message });
  if (!scheme)
    return yield* unsupported(
      certificate.signatureAlgorithm,
      `Unsupported signature algorithm ${certificate.signatureAlgorithm}`,
    );
  if ("hash" in scheme && scheme.hash === "SHA-1" && !allowSha1)
    return yield* unsupported(
      certificate.signatureAlgorithm,
      "Signatures with SHA-1 can be forged",
    );
  const key = issuer.publicKey;
  if (!key)
    return yield* unsupported(issuer.publicKeyAlgorithm, "The key of the issuer is not supported");
  if (!canMake(key, scheme)) return false;

  const signature =
    key.type === "EC" ? rawEcdsa(certificate.signature, SIZES[key.curve]) : certificate.signature;
  // workerd throws for an Ed25519 signature of another length.
  if (!signature || (key.type === "Ed25519" && signature.length !== 64)) return false;
  const { subtle } = yield* WebCrypto.get(provider);
  const imported = await Result.try(() => importKey(subtle, key, issuer.spki, scheme));
  if (!imported.ok)
    return yield* unsupported(
      issuer.publicKeyAlgorithm,
      "This platform refuses the key of the issuer",
    );
  if (!fitsKey(imported.value, signature)) return false;
  return yield* run("X509.verify", () =>
    subtle.verify(scheme, imported.value, input(signature), input(certificate.tbs)),
  );
});
