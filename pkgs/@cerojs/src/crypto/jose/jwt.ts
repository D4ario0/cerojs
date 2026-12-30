/**
 * Verify a token (JWT) that another service signed, and get its claims with the types of your schema.
 * @module
 */

import { check } from "../../_internal/crypto.ts";
import * as Base64 from "../../encoding/base64.ts";
import { parse } from "../../encoding/json.ts";
import { decode as utf8 } from "../../encoding/utf8.ts";
import { Result, type AsyncResult } from "../../result.ts";
import {
  parseAsync,
  type InferOutput,
  type SchemaError,
  type StandardSchemaV1,
} from "../../schema.ts";
import type { CryptoError } from "../errors.ts";
import * as WebCrypto from "../web-crypto.ts";
import { algorithm, checkKey, fits, verifySignature } from "./algorithm.ts";
import { InvalidToken, TokenExpired } from "./errors.ts";
import type { KeySet } from "./jwks.ts";

/** The options of `verify`: what the token must contain to be accepted. */
export interface VerifyOptions<S extends StandardSchemaV1> {
  /** The schema of the claims. `verify` applies it only after all other checks pass. */
  readonly schema: S;
  /** The accepted issuer, or a list of them. The `iss` of the token must be one of these. */
  readonly issuer: string | readonly string[];
  /** The name of this service, or a list of names. The `aud` of the token must include one of them. */
  readonly audience: string | readonly string[];
  /**
   * The required `typ` of the token, such as `"at+jwt"` when the issuer makes several kinds of token. `verify`
   * does not check `typ` by default.
   */
  readonly type?: string;
  /** The allowed difference in seconds between your clock and the clock of the issuer. 0 by default. */
  readonly toleranceSeconds?: number;
  /**
   * With `true`, also accept a token without `exp`, which stays valid until its key changes. `false` by
   * default.
   */
  readonly allowNoExpiry?: boolean;
  readonly provider?: Crypto;
}

type Json = Readonly<Record<string, unknown>>;

const invalid = (reason: InvalidToken["reason"], message: string) =>
  InvalidToken.fail({ reason, message });

/** Decode one part of a token. `undefined` unless `part` is the canonical Base64 of its bytes. */
function bytes(part: string): Uint8Array | undefined {
  const decoded = Base64.decodeUrl(part);
  return decoded.ok && Base64.encodeUrl(decoded.value) === part ? decoded.value : undefined;
}

function object(part: string): Json | undefined {
  const data = bytes(part);
  const value = data && utf8(data).flatMap(parse);
  return value?.ok &&
    typeof value.value === "object" &&
    value.value !== null &&
    !Array.isArray(value.value)
    ? (value.value as Json)
    : undefined;
}

function list(
  name: string,
  value: string | readonly string[],
): Result<readonly string[], CryptoError> {
  const all = typeof value === "string" ? [value] : value;
  // A variable that is not set must not turn the check off.
  return check(
    Array.isArray(all) &&
      all.length > 0 &&
      all.every((item) => typeof item === "string" && item !== ""),
    "Jwt.verify",
    `the ${name}`,
  ).map(() => all);
}

const isTime = (value: unknown): value is number | undefined =>
  value === undefined || (typeof value === "number" && Number.isFinite(value));

/** The media type of a `typ`, without the optional `application/` prefix. */
const mediaType = (typ: unknown): string =>
  String(typ)
    .toLowerCase()
    .replace(/^application\//, "");

/**
 * Verify a signed JWT and return its claims. `verify` checks in this order: the signature, `type`, the issuer,
 * the audience, the dates, and last your schema.
 *
 * The algorithm in the token must fit the key, and `none` is refused. When a JWK in a set has no `alg`, the
 * token chooses among the algorithms that fit that key: for an RSA key, the `RS` and `PS` algorithms. A token
 * stays valid until its `exp`, because `verify` does not check revocation.
 *
 * | The problem | The error |
 * | --- | --- |
 * | The token is not acceptable | `InvalidToken` |
 * | The token expired | `TokenExpired` |
 * | The claims do not match the schema | `SchemaError` |
 * | A remote key set cannot load | `JwksError` |
 * | The `CryptoKey` cannot verify JWTs, `issuer` or `audience` is empty, or `toleranceSeconds` is negative | `CryptoError` |
 *
 * @param key - A `CryptoKey` for verifying, or the keys of `Jwks`.
 *
 * @example
 * ```ts
 * import { Jwt } from "cerojs/crypto/jose";
 *
 * const claims = yield* Jwt.verify(token, key, {
 *   schema: z.object({ sub: z.string() }),
 *   issuer: "https://app.example.com",
 *   audience: "https://api.example.com",
 *   toleranceSeconds: 30,
 * });
 * ```
 */
export const verify: <S extends StandardSchemaV1, E = never>(
  token: string,
  key: CryptoKey | KeySet<E>,
  options: VerifyOptions<S>,
) => AsyncResult<InferOutput<S>, InvalidToken | TokenExpired | SchemaError | CryptoError | E> =
  /* @__PURE__ */ Result.fn("Jwt.verify")(async function* (
    token: string,
    key: CryptoKey | KeySet<any>,
    {
      schema,
      type,
      toleranceSeconds = 0,
      allowNoExpiry = false,
      provider,
      ...options
    }: VerifyOptions<StandardSchemaV1>,
  ) {
    const issuers = yield* list("issuer", options.issuer);
    const audiences = yield* list("audience", options.audience);
    yield* check(toleranceSeconds >= 0, this.name, "toleranceSeconds of 0 or more");
    const { subtle } = yield* WebCrypto.get(provider);
    if (!("find" in key)) yield* checkKey(key);

    const [head, body, tail, ...rest] = token.split(".", 4) as [string, string?, string?, string?];
    const header = object(head);
    const signature = tail ? bytes(tail) : undefined;
    if (
      !header ||
      !body ||
      !signature ||
      rest.length ||
      typeof header.alg !== "string" ||
      !(header.kid === undefined || typeof header.kid === "string")
    )
      return yield* invalid("malformed", "Not a signed JWT");
    // Extensions that we must understand to accept it, and we have none.
    if (header.crit !== undefined)
      return yield* invalid("malformed", "It needs an extension that is not supported");

    const { alg, kid } = header as { alg: string; kid?: string };
    const params = algorithm(alg);
    if (!params) return yield* invalid("algorithm", "Its algorithm is not supported");
    const chosen: CryptoKey | undefined =
      "find" in key ? yield* key.find({ alg, ...(kid !== undefined && { kid }) }) : key;
    if (!chosen) return yield* invalid("unknown-key", "No key of the set is for this token");
    if (!fits(chosen, params))
      return yield* invalid("algorithm", "The key is for another algorithm");
    if (!(yield* verifySignature(params, chosen, signature, `${head}.${body}`, subtle)))
      return yield* invalid("signature", "Wrong signature");

    const claims = object(body);
    if (!claims || !isTime(claims.exp) || !isTime(claims.nbf))
      return yield* invalid("malformed", "Its claims are not valid");
    if (
      type !== undefined &&
      (header.typ === undefined || mediaType(header.typ) !== mediaType(type))
    )
      return yield* invalid("type", `It is not of the type ${type}`);
    if (!issuers.includes(claims.iss as string))
      return yield* invalid("issuer", "Another service issued it");
    const intended = Array.isArray(claims.aud) ? claims.aud : [claims.aud];
    if (!intended.some((audience) => audiences.includes(audience as string)))
      return yield* invalid("audience", "It is for another service");

    const now = Date.now() / 1000;
    if (claims.nbf !== undefined && now < claims.nbf - toleranceSeconds)
      return yield* invalid("not-yet-valid", "It is not valid yet");
    if (claims.exp === undefined) {
      if (!allowNoExpiry) return yield* invalid("no-expiry", "It never expires");
    } else if (now >= claims.exp + toleranceSeconds) {
      return yield* TokenExpired.make({ expiredAt: claims.exp, message: "The token expired" });
    }
    return yield* parseAsync(schema, claims);
  }) as never;
