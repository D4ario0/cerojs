/**
 * Check a token that another service signed, and get its claims with their types.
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

/** What the token must say to be accepted. */
export interface VerifyOptions<S extends StandardSchemaV1> {
  /** What the claims must look like. Only checked once the token is known to be good. */
  readonly schema: S;
  /** Who must have issued it, as in its `iss`, or a list of them. */
  readonly issuer: string | readonly string[];
  /** Whom it must be for: this service, as in its `aud`. With a list, one of them is enough. */
  readonly audience: string | readonly string[];
  /** The `typ` it must have, such as `"at+jwt"` when the same issuer makes tokens of several kinds. */
  readonly type?: string;
  /** How far the clocks of both sides may be apart. 0 by default. */
  readonly toleranceSeconds?: number;
  /** Also accept a token without `exp`, which is valid until its key changes. `false` by default. */
  readonly allowNoExpiry?: boolean;
  readonly provider?: Crypto;
}

type Json = Readonly<Record<string, unknown>>;

const invalid = (reason: InvalidToken["reason"], message: string) =>
  InvalidToken.fail({ reason, message });

/** The bytes of a part, only from the one text that writes them. */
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

/** The media type of a `typ`, where `application/` can be left out. */
const mediaType = (typ: unknown): string =>
  String(typ)
    .toLowerCase()
    .replace(/^application\//, "");

/**
 * Check a signed JWT and give its claims. It checks the signature, who issued it, whom it is for and its
 * dates, in that order, and then the claims with your schema.
 *
 * The algorithm is that of the key. A token that names another, or `none`, is refused.
 *
 * @param key - A `CryptoKey` for verifying, or the keys of `Jwks`.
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
