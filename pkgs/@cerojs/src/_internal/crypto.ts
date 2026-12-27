import { CryptoError } from "../crypto/errors.ts";
import * as WebCrypto from "../crypto/web-crypto.ts";
import { encode as utf8 } from "../encoding/utf8.ts";
import type { Redacted } from "../logging/redacted.ts";
import { Result, type AsyncResult } from "../result.ts";
import type { AnyTaggedError } from "../tagged-error.ts";

/** SHA-2, for hashes, HMAC and key derivation. */
export type HashAlgorithm = "SHA-256" | "SHA-384" | "SHA-512";
export type AesSize = 128 | 192 | 256;
export type AesOptions = WebCrypto.KeyOptions & { readonly length?: AesSize };

/** With the hash that goes with it, as in the ES256, ES384 and ES512 of JWT, and the size of its secrets in bits. */
export const CURVES = {
  "P-256": { hash: "SHA-256", bits: 256 },
  "P-384": { hash: "SHA-384", bits: 384 },
  "P-521": { hash: "SHA-512", bits: 528 },
} as const;
export type Curve = keyof typeof CURVES;

/** `yield*` it, to stop with a `CryptoError` when `ok` is false. */
export const check = (
  ok: boolean,
  operation: string,
  expected: string,
): Result<void, CryptoError> =>
  ok
    ? Result.ok(undefined)
    : CryptoError.fail({ operation, message: `${operation}: expected ${expected}` });

export const checkCurve = (operation: string, curve: string): Result<Curve, CryptoError> =>
  check(
    Object.hasOwn(CURVES, curve),
    operation,
    `the curve P-256, P-384 or P-521, got ${curve}`,
  ).map(() => curve as Curve);

/** The parameters to make a key of `algorithm`, which only has a curve to choose when it is `ec`. */
export const curveParams = (
  operation: string,
  algorithm: string,
  ec: boolean,
  curve: Curve | undefined,
): Result<{ name: string; namedCurve?: Curve }, CryptoError> =>
  ec
    ? checkCurve(operation, curve ?? "P-256").map((namedCurve) => ({ name: algorithm, namedCurve }))
    : check(curve === undefined, operation, `no curve for ${algorithm}`).map(() => ({
        name: algorithm,
      }));

export const checkHash = (operation: string, hash: string): Result<void, CryptoError> =>
  check(
    hash === "SHA-256" || hash === "SHA-384" || hash === "SHA-512",
    operation,
    `SHA-256, SHA-384 or SHA-512, got ${hash}`,
  );

export const checkKey = (
  operation: string,
  key: CryptoKey,
  ...names: string[]
): Result<void, CryptoError> =>
  check(
    names.includes(key.algorithm.name),
    operation,
    `a key for ${names.join(" or ")}, got one for ${key.algorithm.name}`,
  );

export const checkInteger = (
  operation: string,
  name: string,
  value: number,
  min: number,
  max: number,
): Result<void, CryptoError> =>
  check(
    Number.isSafeInteger(value) && value >= min && value <= max,
    operation,
    `${name} from ${min} to ${max}, got ${value}`,
  );

/** Run a Web Crypto call. `known` gives the error of bad input, and `undefined` for the rest: a `CryptoError`. */
export const attempt = <T, E extends AnyTaggedError>(
  operation: string,
  call: () => Promise<T>,
  known: (name: string, cause: unknown) => E | undefined,
): AsyncResult<T, E | CryptoError> =>
  Result.try(
    async () => call(),
    (cause: unknown): E | CryptoError =>
      known((cause as { name?: string } | undefined)?.name ?? "", cause) ??
      CryptoError.make({ operation, message: `${operation}: Web Crypto refused the call`, cause }),
  ) as AsyncResult<T, E | CryptoError>;

/** Run a Web Crypto call that only a wrong argument can make fail. */
export const run = <T>(operation: string, call: () => Promise<T>): AsyncResult<T, CryptoError> =>
  attempt<T, never>(operation, call, () => undefined);

/**
 * Whether a signature is as long as the RSA key, which RFC 8017 asks for. OpenSSL, and so Node, takes one of
 * RSA-PSS that lost a leading zero. `true` for a key that is not RSA.
 */
export function fitsKey(key: CryptoKey, signature: Uint8Array): boolean {
  const { modulusLength } = key.algorithm as Partial<RsaKeyAlgorithm>;
  return modulusLength === undefined || signature.length === Math.ceil(modulusLength / 8);
}

/** Web Crypto rejects shared memory. A view keeps its visible range. */
export const input = (data: string | Uint8Array): Uint8Array<ArrayBuffer> =>
  typeof data === "string"
    ? utf8(data)
    : data.buffer instanceof ArrayBuffer
      ? (data as Uint8Array<ArrayBuffer>)
      : new Uint8Array(data);

export const bytes = (data: ArrayBuffer): Uint8Array<ArrayBuffer> => new Uint8Array(data);

export const rsa = (name: "RSA-PSS" | "RSA-OAEP" | "RSASSA-PKCS1-v1_5") => ({
  name,
  modulusLength: 3072,
  publicExponent: new Uint8Array([1, 0, 1]),
  hash: "SHA-256",
});

export const generateAes = (
  operation: string,
  name: string,
  usages: KeyUsage[],
  { length = 256, extractable = false, provider }: AesOptions,
): AsyncResult<CryptoKey, CryptoError> =>
  Result.gen(async function* () {
    yield* check(
      length === 128 || length === 192 || length === 256,
      operation,
      `a length of 128, 192 or 256 bits, got ${length}`,
    );
    const { subtle } = yield* WebCrypto.get(provider);
    return yield* run(
      operation,
      () => subtle.generateKey({ name, length }, extractable, usages) as Promise<CryptoKey>,
    );
  });

// By its method, not `instanceof`: the app may have two copies of cerojs.
export const reveal = <T extends string | Uint8Array>(secret: T | Redacted<T>): T =>
  typeof secret === "object" && "reveal" in secret ? secret.reveal() : (secret as T);
