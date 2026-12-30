// The public members of a JWK, for the algorithm that the key is for. Shared by `Jwk` and `Jwks`.

import { algorithm } from "./algorithm.ts";

export type Jwk = Readonly<Record<string, unknown>>;

/** The public members of `jwk` that `alg` uses, or `undefined` if the key is not for `alg`. */
export function publicPart(jwk: Jwk, alg: string): JsonWebKey | undefined {
  const params = algorithm(alg)?.import;
  if (!params) return undefined;
  if (
    jwk.alg !== undefined &&
    jwk.alg !== alg &&
    !(params.name === "Ed25519" && (jwk.alg === "EdDSA" || jwk.alg === "Ed25519"))
  )
    return undefined;
  if (jwk.use !== undefined && jwk.use !== "sig") return undefined;
  if (Array.isArray(jwk.key_ops) && !jwk.key_ops.includes("verify")) return undefined;
  const { kty, crv, x, y, n, e } = jwk as JsonWebKey;
  switch (params.name) {
    case "RSASSA-PKCS1-v1_5":
    case "RSA-PSS":
      return kty === "RSA" ? { kty, n, e } : undefined;
    case "ECDSA":
      return kty === "EC" && crv === (params as EcKeyImportParams).namedCurve
        ? { kty, crv, x, y }
        : undefined;
    case "Ed25519":
      return kty === "OKP" && crv === "Ed25519" ? { kty, crv, x } : undefined;
    // A shared secret has no place in a list of public keys.
    default:
      return undefined;
  }
}
