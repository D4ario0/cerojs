/**
 * SHA-3 digests, for what asks for them.
 *
 * SHA-2 is not broken, so `Hash` is still the one to use by default. SHA-3 works in another way inside, which is
 * why some protocols and rules ask for it, alone or next to SHA-2.
 *
 * Node and Bun have it, and Workers does not. There the work is done by
 * [noble](https://github.com/paulmillr/noble-hashes), by Paul Miller, which is included as he publishes it. The
 * digest is the same, and it is always a promise, so your code does not know which one it was. The platform is 2
 * to 3 times faster with 1 KB or more, so it is the default where there is one.
 *
 * It is not in `Hash` because a bundler keeps a module whole: who only needs SHA-256 would ship it too.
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

/** By the size of the digest, in bits. */
export type Algorithm = "SHA3-256" | "SHA3-384" | "SHA3-512";

interface NodeHashes {
  createHash?(name: string): { update(data: Uint8Array): { digest(): Uint8Array } };
}

const ours = (algorithm: Algorithm) =>
  algorithm === "SHA3-256" ? sha3_256 : algorithm === "SHA3-384" ? sha3_384 : sha3_512;

/** The digest of bytes, or of the UTF-8 bytes of a string. With `native: false`, noble does it everywhere. */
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
