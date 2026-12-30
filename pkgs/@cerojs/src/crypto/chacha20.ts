/**
 * Encryption with ChaCha20-Poly1305 (RFC 8439), which hides the data and detects any change to it.
 *
 * `Aead` does the same job with AES. Use `Aead` by default, and use `ChaCha20` when a protocol or a system
 * requires it.
 *
 * Most platforms do not have ChaCha20-Poly1305 in Web Crypto. Node and Workers have it in `node:crypto`, and
 * cerojs uses that there. In the browser and in Bun, cerojs uses the code of
 * [noble](https://github.com/paulmillr/noble-ciphers), by Paul Miller, included as he publishes it. Both
 * implementations give the same result. `encrypt` and `decrypt` always return a promise.
 *
 * noble works on the key bytes in JavaScript, so the key is not a `CryptoKey`, which hides its bytes from
 * JavaScript. The key is a `Redacted`: it does not print and the logger masks it, but code that calls `reveal`
 * gets the bytes. If that is a risk for you, use `Aead`, whose keys cannot be read by default.
 *
 * Each `encrypt` picks a new random `iv`, which is not secret: store it next to the ciphertext. Change the key
 * before you encrypt 4 billion messages with it, because a repeated `iv` reveals data.
 *
 * @example
 * ```ts
 * import { ChaCha20 } from "cerojs/crypto";
 *
 * const key = ChaCha20.generateKey();
 * const sealed = yield* ChaCha20.encrypt("hello", key, { additionalData: "user:1" });
 *
 * const bytes = yield* ChaCha20.decrypt(sealed, key, { additionalData: "user:1" }); // or DecryptionFailed
 * ```
 *
 * @example Keep the key as text, and read it again
 * ```ts
 * const secret = Base64.encode(key.reveal());
 * const same = yield* ChaCha20.key(yield* Base64.decode(env.ENCRYPTION_KEY)); // InvalidKey, Base64Error
 * ```
 * @module
 */

import { chacha20poly1305 } from "../../../_internal/src/noble/ciphers/chacha.ts";
import { input } from "../_internal/crypto.ts";
import { nodeCrypto, type NativeOptions } from "../_internal/node-crypto.ts";
import { random } from "../_internal/random.ts";
import { concat } from "../encoding/bytes.ts";
import { Redacted } from "../logging/redacted.ts";
import { Result, type AsyncResult } from "../result.ts";
import type { Sealed } from "./aead.ts";
import { CryptoError, DecryptionFailed, InvalidKey } from "./errors.ts";

/**
 * A key of 32 secret bytes. The key does not print. `reveal()` returns the bytes, so that you can store them
 * somewhere safe.
 */
export type Key = Redacted<Uint8Array<ArrayBuffer>>;

/**
 * The options of `encrypt` and `decrypt`. The option `native` is `true` by default. With `true`, ChaCha20 uses
 * `node:crypto` where that has the cipher. With `false`, it always uses noble.
 */
export interface Options extends NativeOptions {
  /** Data that the tag authenticates but `encrypt` does not encrypt. Empty by default. */
  readonly additionalData?: string | Uint8Array;
}

const NAME = "chacha20-poly1305";
const TAG = 16;

interface NodeCipher {
  setAAD(data: Uint8Array): unknown;
  update(data: Uint8Array): Uint8Array;
  final(): Uint8Array;
}
type Make<C> = (name: string, key: Uint8Array, iv: Uint8Array, options: object) => C;
interface NodeCiphers {
  createCipheriv: Make<NodeCipher & { getAuthTag(): Uint8Array }>;
  createDecipheriv: Make<NodeCipher & { setAuthTag(tag: Uint8Array): unknown }>;
}

/**
 * The cipher of `node:crypto`, or `undefined`. Bun has these functions, but they throw for this cipher name.
 */
function native<K extends keyof NodeCiphers>(
  make: K,
  key: Uint8Array,
  iv: Uint8Array,
  options: Options,
): ReturnType<NodeCiphers[K]> | undefined {
  const node = options.native === false ? undefined : nodeCrypto<NodeCiphers>();
  if (!node?.[make]) return undefined;
  const made = Result.try(() => node[make]!(NAME, key, iv, { authTagLength: TAG }));
  return made.ok ? (made.value as ReturnType<NodeCiphers[K]>) : undefined;
}

function reveal(operation: string, key: Key): Result<Uint8Array, CryptoError> {
  const bytes: unknown = key?.reveal?.();
  return bytes instanceof Uint8Array && bytes.length === 32
    ? Result.ok(bytes)
    : CryptoError.fail({
        operation,
        message: `${operation}: expected a key of ChaCha20.generateKey or ChaCha20.key`,
      });
}

/** Make a key. */
export const generateKey = (): Key => Redacted.make(random(32));

/**
 * Use 32 random bytes as a key. `key` copies the bytes. Another length is an `InvalidKey`. To make a key from a
 * password, first derive the bytes with `Kdf.pbkdf2`.
 */
export const key = (bytes: Uint8Array): Result<Key, InvalidKey> =>
  bytes.length === 32
    ? Result.ok(Redacted.make(new Uint8Array(bytes)))
    : InvalidKey.fail({ message: `A ChaCha20 key has 32 bytes, got ${bytes.length}` });

/**
 * Encrypt bytes, or the UTF-8 bytes of a string. The last 16 bytes of `ciphertext` are the authentication tag.
 */
export const encrypt = (
  data: string | Uint8Array,
  key: Key,
  options: Options = {},
): AsyncResult<{ iv: Uint8Array<ArrayBuffer>; ciphertext: Uint8Array<ArrayBuffer> }, CryptoError> =>
  Result.gen(async function* () {
    const secret = yield* reveal("ChaCha20.encrypt", key);
    const iv = random(12);
    const plain = input(data);
    const extra = input(options.additionalData ?? "");
    const cipher = native("createCipheriv", secret, iv, options);
    if (!cipher)
      return { iv, ciphertext: new Uint8Array(chacha20poly1305(secret, iv, extra).encrypt(plain)) };
    cipher.setAAD(extra);
    const start = cipher.update(plain);
    return { iv, ciphertext: concat([start, cipher.final(), cipher.getAuthTag()]) };
  });

/**
 * Check and decrypt the output of `encrypt`. It also reads the output of another library that uses a 12 byte
 * `iv` and puts the tag at the end of the ciphertext.
 */
export const decrypt = /* @__PURE__ */ Result.fn("ChaCha20.decrypt")(async function* (
  sealed: Sealed,
  key: Key,
  options: Options = {},
) {
  const secret = yield* reveal(this.name, key);
  const { iv } = sealed;
  if (iv.length !== 12)
    return yield* DecryptionFailed.make({ message: `The iv has 12 bytes, got ${iv.length}` });
  const ciphertext = input(sealed.ciphertext);
  if (ciphertext.length < TAG)
    return yield* DecryptionFailed.make({ message: "The ciphertext is shorter than its tag" });
  const extra = input(options.additionalData ?? "");
  return yield* Result.try(
    () => {
      const decipher = native("createDecipheriv", secret, iv, options);
      if (!decipher) return new Uint8Array(chacha20poly1305(secret, iv, extra).decrypt(ciphertext));
      decipher.setAuthTag(ciphertext.subarray(-TAG));
      decipher.setAAD(extra);
      const start = decipher.update(ciphertext.subarray(0, -TAG));
      return concat([start, decipher.final()]); // `final` checks the tag, and throws
    },
    (cause) => DecryptionFailed.make({ message: "Wrong key, or the data was changed", cause }),
  );
});
