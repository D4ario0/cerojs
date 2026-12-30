import { Result, type AsyncResult } from "../../result.ts";
import type { CryptoError } from "../errors.ts";
import { check, fitsKey, input, run } from "../../_internal/crypto.ts";

/** A JWT algorithm, as the parameters that Web Crypto takes to import a key and to verify. */
interface Algorithm {
  readonly import:
    | RsaHashedImportParams
    | EcKeyImportParams
    | HmacImportParams
    | { readonly name: "Ed25519" };
  readonly verify: AlgorithmIdentifier | RsaPssParams | EcdsaParams;
}

const CURVES: Record<string, string> = { "256": "P-256", "384": "P-384", "512": "P-521" };

/** The parameters for the JWT algorithm `name`, or `undefined` for an unsupported name, such as `none`. */
export function algorithm(name: string): Algorithm | undefined {
  // Two names for the same: the second is that of RFC 9864.
  if (name === "EdDSA" || name === "Ed25519")
    return { import: { name: "Ed25519" }, verify: "Ed25519" };
  const match = /^(HS|RS|PS|ES)(256|384|512)$/.exec(name);
  if (!match) return undefined;
  const bits = match[2]!;
  const hash = `SHA-${bits}`;
  switch (match[1]) {
    case "HS":
      return { import: { name: "HMAC", hash }, verify: "HMAC" };
    case "RS":
      return { import: { name: "RSASSA-PKCS1-v1_5", hash }, verify: "RSASSA-PKCS1-v1_5" };
    case "PS":
      return {
        import: { name: "RSA-PSS", hash },
        verify: { name: "RSA-PSS", saltLength: Number(bits) / 8 },
      };
    default:
      return {
        import: { name: "ECDSA", namedCurve: CURVES[bits]! },
        verify: { name: "ECDSA", hash },
      };
  }
}

type KeyDetails = KeyAlgorithm & {
  readonly hash?: KeyAlgorithm;
  readonly namedCurve?: string;
  readonly modulusLength?: number;
};

/** Whether `key` is a key for this algorithm. The algorithm that the token names must match the key. */
export function fits(key: CryptoKey, { import: wanted }: Algorithm): boolean {
  const { name, hash, namedCurve } = key.algorithm as KeyDetails;
  const { hash: wantedHash, namedCurve: wantedCurve } = wanted as {
    hash?: string;
    namedCurve?: string;
  };
  return name === wanted.name && hash?.name === wantedHash && namedCurve === wantedCurve;
}

/** RFC 7518 asks for 2048 bits or more. */
export const isStrong = (key: CryptoKey): boolean =>
  ((key.algorithm as KeyDetails).modulusLength ?? 2048) >= 2048;

/** A key that can never verify a JWT is a `CryptoError`, because the fault is not in the token. */
export const checkKey = (key: CryptoKey): Result<void, CryptoError> =>
  Result.gen(function* () {
    const operation = "Jwt.verify";
    const { name, hash } = key.algorithm as KeyDetails;
    const known = [
      "HS256",
      "HS384",
      "HS512",
      "RS256",
      "RS384",
      "RS512",
      "PS256",
      "PS384",
      "PS512",
      "ES256",
      "ES384",
      "ES512",
      "EdDSA",
    ];
    yield* check(
      known.some((name) => fits(key, algorithm(name)!)),
      operation,
      `a key for JWT, got one for ${name}${hash ? ` with ${hash.name}` : ""}`,
    );
    yield* check(
      key.usages.includes("verify"),
      operation,
      `a public or shared key with the usage "verify"`,
    );
    yield* check(isStrong(key), operation, "an RSA key of 2048 bits or more");
  });

export const verifySignature = (
  { verify }: Algorithm,
  key: CryptoKey,
  signature: Uint8Array,
  data: string,
  subtle: SubtleCrypto,
): AsyncResult<boolean, CryptoError> =>
  Result.gen(async function* () {
    // workerd throws for another length, where the others answer false.
    if (verify === "Ed25519" && signature.length !== 64) return false;
    if (!fitsKey(key, signature)) return false;
    return yield* run("Jwt.verify", () =>
      subtle.verify(verify, key, input(signature), input(data)),
    );
  });
