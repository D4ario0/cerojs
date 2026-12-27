/**
 * The public keys that tokens are checked with: those you already have, or those a service publishes.
 *
 * A service changes its keys from time to time. `remote` loads them with the first token, keeps them, and asks
 * again when a token names one that it does not know, so nobody has to deploy.
 * @module
 */

import { parse } from "../../encoding/json.ts";
import { Http, type HttpOptions } from "../../http/index.ts";
import { Result, type AsyncResult } from "../../result.ts";
import { algorithm, isStrong } from "./algorithm.ts";
import { JwksError } from "./errors.ts";
import { publicPart, type Jwk } from "./jwk-members.ts";

/** Which key a token asks for. */
export interface KeyRequest {
  readonly alg: string;
  readonly kid?: string;
}

/** Public keys to choose from, by the `kid` of a token. `E` is how looking for one can fail. */
export interface KeySet<out E = never> {
  /** `undefined` if it has no key for that. */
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
 * Keys that you already have, such as those of `await auth.api.getJwks()` in the service that runs Better
 * Auth. Those that JWT cannot use are skipped. Without a list of keys, verifying with it gives a
 * `JwksError`.
 */
export function local(
  jwks: JsonWebKeySet,
  options: { readonly provider?: Crypto } = {},
): KeySet<JwksError> {
  if (!isKeySet(jwks)) return refused("Jwks.local: expected an object with a list of keys");
  return fromKeys(jwks, options.provider);
}

/** When to load the keys again, and how to ask for them. */
export interface RemoteOptions extends Pick<HttpOptions, "fetch" | "headers" | "retry"> {
  /** Load the keys again after this long, so that a key they remove stops working. 10 minutes by default. */
  readonly maxAgeMs?: number;
  /**
   * An unknown `kid` can be a new key, so it loads them again, but not more often than this. It keeps
   * made-up tokens from sending a request each. 30 seconds by default.
   */
  readonly cooldownMs?: number;
  /** 5 seconds by default. */
  readonly timeoutMs?: number;
  readonly provider?: Crypto;
}

/**
 * The keys that a service publishes. Make it once, outside of the request: it loads them with the first
 * token, and remembers them while the isolate lives.
 *
 * Whoever controls the URL can sign tokens, so it should be `https`, and never come from a token.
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
