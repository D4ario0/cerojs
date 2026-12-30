/**
 * The public keys that verify tokens: keys that you already have, or keys that a service publishes.
 *
 * A service changes its keys from time to time, so you do not have to deploy when it does. `remote` loads the
 * keys for the first token and keeps them. It loads them again when they are older than `maxAgeMs`. It also
 * loads them again when it finds no key for a token, at most once per `cooldownMs`.
 *
 * A token without a `kid` gets a key only when exactly one key in the set fits its algorithm. A shared secret
 * (`oct`) in a set is never used.
 * @module
 */

import { parse } from "../../encoding/json.ts";
import { Http, type HttpOptions } from "../../http/index.ts";
import { Result, type AsyncResult } from "../../result.ts";
import { algorithm, isStrong } from "./algorithm.ts";
import { JwksError } from "./errors.ts";
import { publicPart, type Jwk } from "./jwk-members.ts";

/** The `alg` and `kid` of a token, which select a key. */
export interface KeyRequest {
  readonly alg: string;
  readonly kid?: string;
}

/** Public keys, from which the `alg` and `kid` of a token select one. `E` is the error that `find` can give. */
export interface KeySet<out E = never> {
  /** `undefined` if the set has no single key for the request. */
  find(request: KeyRequest): AsyncResult<CryptoKey | undefined, E>;
}

/** A JSON Web Key Set (RFC 7517). */
export interface JsonWebKeySet {
  readonly keys: readonly object[];
}

const isKeySet = (value: unknown): value is JsonWebKeySet =>
  typeof value === "object" &&
  value !== null &&
  Array.isArray((value as JsonWebKeySet).keys) &&
  (value as JsonWebKeySet).keys.every((key) => typeof key === "object" && key !== null);

function fromKeys({ keys }: JsonWebKeySet, provider: Crypto | undefined): KeySet {
  const imported = new Map<string, CryptoKey>();
  return {
    find: ({ alg, kid }) =>
      Result.fromAsync(async () => {
        const found = keys.flatMap((key, i) => {
          const jwk =
            kid === undefined || (key as Jwk).kid === kid ? publicPart(key as Jwk, alg) : undefined;
          return jwk ? [{ jwk, id: `${i} ${alg}` }] : [];
        });
        // Without a `kid`, more than one could be it. Trying them all would let a token make us work.
        if (found.length !== 1) return Result.ok(undefined);
        const { jwk, id } = found[0]!;
        const known = imported.get(id);
        if (known) return Result.ok(known);
        const { subtle } = provider ?? globalThis.crypto;
        const key = await Result.try(() =>
          subtle.importKey("jwk", jwk, algorithm(alg)!.import, false, ["verify"]),
        );
        // A key that is broken or too short is as good as none.
        if (!key.ok || !isStrong(key.value)) return Result.ok(undefined);
        imported.set(id, key.value);
        return Result.ok(key.value);
      }) as AsyncResult<CryptoKey | undefined, never>,
  };
}

const refused = (message: string): KeySet<JwksError> => ({
  find: () => Result.fromAsync(async () => JwksError.fail({ message, cause: undefined })),
});

/**
 * Make a key set from keys that you already have, such as the result of `await auth.api.getJwks()` in the
 * service that runs Better Auth. The set ignores keys that cannot verify a JWT. If `jwks` has no list of keys,
 * `find` gives a `JwksError`.
 */
export function local(
  jwks: JsonWebKeySet,
  options: { readonly provider?: Crypto } = {},
): KeySet<JwksError> {
  if (!isKeySet(jwks)) return refused("Jwks.local: expected an object with a list of keys");
  return fromKeys(jwks, options.provider);
}

/** The options of `remote`: when to load the keys again, and how to request them. */
export interface RemoteOptions extends Pick<HttpOptions, "fetch" | "headers" | "retry"> {
  /**
   * The age in milliseconds after which `remote` loads the keys again, so that a removed key stops working. 10
   * minutes by default.
   */
  readonly maxAgeMs?: number;
  /**
   * The minimum time in milliseconds between loads that a missing key causes. An unknown `kid` can be a new
   * key, so `remote` loads the keys again. This limit stops made-up tokens from causing one request each. 30
   * seconds by default.
   */
  readonly cooldownMs?: number;
  /** The time limit of one load, in milliseconds. 5 seconds by default. */
  readonly timeoutMs?: number;
  readonly provider?: Crypto;
}

/**
 * The keys that a service publishes at `url`. Call `remote` once, outside of the request handler. The key set
 * loads the keys for the first token, and keeps them while the isolate lives.
 *
 * A person who controls the URL can sign tokens that you accept. So use an `https` URL, and never take the URL
 * from a token. `remote` does not check either.
 *
 * A failed load is a `JwksError`, and the next token tries again. `remote` does not use keys older than
 * `maxAgeMs`. So a long outage of the service makes every token fail.
 */
export function remote(url: string | URL, options: RemoteOptions = {}): KeySet<JwksError> {
  const { maxAgeMs = 600_000, cooldownMs = 30_000, timeoutMs = 5_000, provider, ...http } = options;
  if (!(maxAgeMs >= 0 && cooldownMs >= 0))
    return refused("Jwks.remote: expected maxAgeMs and cooldownMs of 0 or more");
  let loaded: { readonly keys: KeySet; readonly at: number } | undefined;

  const load = Result.fn("Jwks.remote")(async function* () {
    const failed = (cause: unknown) =>
      JwksError.make({ message: `Could not load the keys: ${(cause as Error).message}`, cause });
    const body = yield* Http.get(url, { ...http, timeoutMs })
      .text()
      .flatMap(parse)
      .mapError(failed);
    if (!isKeySet(body)) return yield* failed(new TypeError("The answer is not a key set"));
    return fromKeys(body, provider);
  });

  return {
    find: Result.fn("Jwks.find")(async function* (request: KeyRequest) {
      if (loaded) {
        const age = Date.now() - loaded.at;
        const key = age < maxAgeMs ? yield* loaded.keys.find(request) : undefined;
        if (key || age < Math.min(cooldownMs, maxAgeMs)) return key;
      }
      // Requests that arrive meanwhile load them too: in Workers, one cannot wait for what another started.
      const keys = yield* load();
      loaded = { keys, at: Date.now() };
      return yield* keys.find(request);
    }),
  };
}
