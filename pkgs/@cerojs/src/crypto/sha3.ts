/**
 * SHA-3 digests, for protocols and rules that require them.
 *
 * SHA-2 is not broken, so use `Hash` by default. SHA-3 has a different internal design from SHA-2. For that
 * reason some protocols and rules require SHA-3, alone or with SHA-2.
 *
 * Node and Bun have SHA-3, and Workers does not. Where the platform does not have SHA-3, cerojs uses
 * [noble](https://github.com/paulmillr/noble-hashes), by Paul Miller, included as he publishes it. Both
 * implementations give the same digest, and `digest` always returns a promise. The platform is 2 to 3 times
 * faster with 1 KB or more, so `digest` uses it by default where it exists.
 *
 * `Sha3` is separate from `Hash` because a bundler keeps a whole module. Code that only needs SHA-256 would
 * also ship SHA-3.
 *
 * @example
 * ```ts
 * import { Sha3 } from "cerojs/crypto";
 * import { Hex } from "cerojs/encoding";
 *
 * Hex.encode(yield* Sha3.digest("abc")); // "3a985da7..."
 * yield* Sha3.digest(bytes, "SHA3-512");
 * ```
 * @module
 */

import { sha3_256, sha3_384, sha3_512 } from "../../../_internal/src/noble/hashes/sha3.ts";
import { check, input } from "../_internal/crypto.ts";
import { nodeCrypto, type NativeOptions } from "../_internal/node-crypto.ts";
import { Result, type AsyncResult } from "../result.ts";
import type { CryptoError } from "./errors.ts";

/** The name gives the size of the digest in bits. */
export type Algorithm = "SHA3-256" | "SHA3-384" | "SHA3-512";

interface NodeHashes {
  createHash?(name: string): { update(data: Uint8Array): { digest(): Uint8Array } };
}

const ours = (algorithm: Algorithm) =>
  algorithm === "SHA3-256" ? sha3_256 : algorithm === "SHA3-384" ? sha3_384 : sha3_512;

/**
 * The SHA-3 digest of bytes, or of the UTF-8 bytes of a string. The boolean option `native` is `true` by
 * default: use the platform where it has SHA-3. With `false`, always use noble.
 */
export const digest = (
  data: string | Uint8Array,
  algorithm: Algorithm = "SHA3-256",
  { native = true }: NativeOptions = {},
): AsyncResult<Uint8Array<ArrayBuffer>, CryptoError> =>
  Result.gen(async function* () {
    yield* check(
      algorithm === "SHA3-256" || algorithm === "SHA3-384" || algorithm === "SHA3-512",
      "Sha3.digest",
      `SHA3-256, SHA3-384 or SHA3-512, got ${algorithm}`,
    );
    const bytes = input(data);
    const node = native ? nodeCrypto<NodeHashes>() : undefined;
    // Workers has `createHash`, and throws for this name.
    const made = node?.createHash && Result.try(() => node.createHash!(algorithm.toLowerCase()));
    return new Uint8Array(made?.ok ? made.value.update(bytes).digest() : ours(algorithm)(bytes));
  });
