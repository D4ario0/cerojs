/**
 * Encryption with ChaCha20-Poly1305 (RFC 8439), which hides the data and detects any change to it.
 *
 * It does the same as `Aead`, which uses AES, and `Aead` is still the one to use by default. This one is for
 * systems that ask for it, as many protocols and libraries do.
 *
 * Web Crypto does not have it in most places. Node and Workers do in `node:crypto`, which is used there, and in
 * the browser and in Bun the work is done by [noble](https://github.com/paulmillr/noble-ciphers), by Paul
 * Miller, included as he publishes it. The result is the same, and always a promise.
 *
 * For the same reason the key is not a `CryptoKey`, which keeps its bytes out of the reach of JavaScript. It is a
 * `Redacted`: it does not print and the logger masks it, but code that calls `reveal` gets the bytes. If that
 * matters, use `Aead`, whose keys cannot be read.
 *
 * Each `encrypt` picks a new `iv`, which is not secret: store it next to the ciphertext. As with `Aead`, change
 * the key before 4 billion messages, since a repeated `iv` gives away what it encrypted.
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

/** 32 secret bytes. They do not print: `reveal()` gives them, to store them somewhere safe. */
export type Key = Redacted<Uint8Array<ArrayBuffer>>;

/** What to tie the ciphertext to. */
export interface Options extends NativeOptions {
  /** Authenticated and not encrypted. */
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

/** The cipher of the platform, or `undefined`. Bun has the function, and throws for this name. */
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

/** Use 32 random bytes as a key. They are copied. For a password, derive them first with `Kdf.pbkdf2`. */
export const key = (bytes: Uint8Array): Result<Key, InvalidKey> =>
  bytes.length === 32
    ? Result.ok(Redacted.make(new Uint8Array(bytes)))
    : InvalidKey.fail({ message: `A ChaCha20 key has 32 bytes, got ${bytes.length}` });

/** Encrypt bytes, or the UTF-8 bytes of a string. The ciphertext ends with a tag of 16 bytes. */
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

/** Check and decrypt what `encrypt` made, or another library with the same `iv` and the tag at the end. */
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
