/**
 * One JSON Web Key (RFC 7517) for one public key: read it to verify with, write a public key so that a service
 * can publish it, and get its thumbprint (RFC 7638), which is a good `kid`.
 *
 * `Jwks` does the same for a list of keys that a service publishes. Use `Jwk` for one key that you pin in your
 * configuration, or one that you generated.
 *
 * @example
 * ```ts
 * import { Jwk, Jwt } from "cerojs/crypto/jose";
 *
 * const key = yield* Jwk.importPublic(PINNED_JWK, "ES256"); // InvalidJwk
 * ```
 * @module
 */

import { check, input, run } from "../../_internal/crypto.ts";
import * as Base64 from "../../encoding/base64.ts";
import { Result, type AsyncResult } from "../../result.ts";
import { CryptoError } from "../errors.ts";
import * as WebCrypto from "../web-crypto.ts";
import { algorithm, isStrong } from "./algorithm.ts";
import { InvalidJwk } from "./errors.ts";
import { publicPart, type Jwk } from "./jwk-members.ts";

/**
 * Read the public key of `alg` from its JWK, to verify tokens with. A private JWK gives its public half: the
 * private members are left out. The key cannot be exported again, but `exportPublic` writes the JWK back.
 */
export const importPublic = (
  jwk: object,
  alg: string,
  options: { readonly provider?: Crypto } = {},
): AsyncResult<CryptoKey, InvalidJwk | CryptoError> =>
  Result.gen(async function* () {
    const params = algorithm(alg);
    if (!params)
      return yield* CryptoError.make({
        operation: "Jwk.importPublic",
        message: `Jwk.importPublic: expected an algorithm of JWT, got ${alg}`,
      });
    const { subtle } = yield* WebCrypto.get(options.provider);
    const members = publicPart(jwk as Jwk, alg);
    if (!members)
      return yield* InvalidJwk.make({
        reason: "algorithm",
        message: `Not a public key for ${alg} with use "sig"`,
      });
    // Public keys hold nothing secret, so they are extractable, which lets `exportPublic` write them again.
    const key = yield* Result.try(
      async () => subtle.importKey("jwk", members, params.import, true, ["verify"]),
      (cause) =>
        InvalidJwk.make({
          reason: "import",
          message: `The key does not import: ${(cause as Error).message}`,
        }),
    );
    // RFC 7518 asks for 2048 bits of RSA, and an EC or Ed25519 key of its curve.
    if (!isStrong(key))
      return yield* InvalidJwk.make({
        reason: "weak",
        message: "An RSA key needs 2048 bits or more",
      });
    return key;
  });

/**
 * The JWK of a public key, to publish it. Its private members are never there, and `key_ops` and `ext` are
 * left out, so that the JWK can be served as it is.
 */
export const exportPublic = (
  key: CryptoKey,
  options: { readonly provider?: Crypto } = {},
): AsyncResult<JsonWebKey, CryptoError> =>
  Result.gen(async function* () {
    yield* check(key.type === "public", "Jwk.exportPublic", `a public key, got a ${key.type} key`);
    const { subtle } = yield* WebCrypto.get(options.provider);
    const jwk = yield* run("Jwk.exportPublic", () => subtle.exportKey("jwk", key));
    delete jwk.key_ops;
    delete jwk.ext;
    return jwk;
  });

// The members that identify a key, in the order that RFC 7638 sorts them.
const REQUIRED: Record<string, readonly string[]> = {
  RSA: ["e", "kty", "n"],
  EC: ["crv", "kty", "x", "y"],
  OKP: ["crv", "kty", "x"],
  oct: ["k", "kty"],
};

/**
 * The thumbprint of a key (RFC 7638): the SHA-256 of its identifying members, as URL-safe Base64. The same key
 * has the same thumbprint, whatever else its JWK says, so it can be the `kid` of a key.
 */
export const thumbprint = (
  jwk: object,
  options: { readonly provider?: Crypto } = {},
): AsyncResult<string, InvalidJwk | CryptoError> =>
  Result.gen(async function* () {
    const record = jwk as Jwk;
    const kty = record.kty;
    if (typeof kty !== "string" || !Object.hasOwn(REQUIRED, kty))
      return yield* InvalidJwk.make({
        reason: "unsupported",
        message: `Unknown key type ${String(kty)}`,
      });
    const members = REQUIRED[kty]!;
    const missing = members.filter((name) => typeof record[name] !== "string");
    if (missing.length > 0)
      return yield* InvalidJwk.make({
        reason: "missing",
        message: `Missing ${missing.join(", ")}`,
      });
    const canonical = JSON.stringify(
      Object.fromEntries(members.map((name) => [name, record[name]])),
    );
    const { subtle } = yield* WebCrypto.get(options.provider);
    const digest = yield* run("Jwk.thumbprint", () => subtle.digest("SHA-256", input(canonical)));
    return Base64.encodeUrl(new Uint8Array(digest));
  });
