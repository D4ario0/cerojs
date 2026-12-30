import { bytes, input } from "../../_internal/crypto.ts";
import type { NativeOptions } from "../../_internal/node-crypto.ts";
import { encode as utf8 } from "../../encoding/utf8.ts";
import { Result } from "../../result.ts";
import { integer, malformed, octets, oid, sequence, type Element } from "../encoding/der.ts";
import { deriveKey, type KdfOptions } from "../legacy/pkcs12-kdf.ts";
import { decryptRc2 } from "../legacy/rc2.ts";
import { decryptTripleDes } from "../legacy/triple-des.ts";

/** Thrown inside this folder. `parse` turns it into an error of its result. */
export class Unsupported extends Error {
  constructor(
    readonly oid: string,
    message = `Unsupported algorithm ${oid}`,
  ) {
    super(message);
  }
}
export class Wrong extends Error {}

export interface Context extends NativeOptions {
  readonly subtle: SubtleCrypto;
  readonly password: string | null;
  /**
   * Read a number of iterations from `field`, and subtract `blocks` times that number from the work limit of
   * the file.
   */
  readonly iterations: (field: Element, blocks: number) => number;
}

const MAX_ITERATIONS = 2_000_000;
const MAX_WORK = 8_000_000;
export const MAX_SALT = 65_536;

/** The maker of a file chooses how much work it takes to open. So limit each derivation and the total. */
export function workLimit(): Context["iterations"] {
  let left = MAX_WORK;
  return (field, blocks) => {
    const count = integer(field);
    if (count < 1n || count > MAX_ITERATIONS)
      malformed(`Expected from 1 to ${MAX_ITERATIONS} iterations`, field);
    left -= Number(count) * blocks;
    return left < 0 ? malformed("Opening it takes too many iterations", field) : Number(count);
  };
}

export function salt(field: Element): Uint8Array {
  const value = octets(field);
  return value.length <= MAX_SALT ? value : malformed("The salt is too long", field);
}

const AES_192 = "2.16.840.1.101.3.4.1.22";

type Cipher = (
  key: Uint8Array,
  iv: Uint8Array,
  data: Uint8Array,
  context: Context,
) => Promise<Uint8Array | undefined> | Uint8Array | undefined;

const aes: Cipher = async (key, iv, data, { subtle }) => {
  const imported = await Result.try(() =>
    subtle.importKey("raw", input(key), "AES-CBC", false, ["decrypt"]),
  );
  // The size is right, so this is a browser without keys of 192 bits.
  if (!imported.ok)
    throw new Unsupported(AES_192, `This platform refuses AES keys of ${key.length * 8} bits`);
  const plain = await Result.try(() =>
    subtle.decrypt({ name: "AES-CBC", iv: input(iv) }, imported.value, input(data)),
  );
  return plain.ok ? bytes(plain.value) : undefined;
};
const tripleDes: Cipher = (key, iv, data, { native }) =>
  decryptTripleDes(key, iv, data, { native });

/** Ciphers whose key comes from the PKCS#12 key derivation with SHA-1. */
const OLD: Record<string, readonly [Cipher, keySize: number]> = {
  "1.2.840.113549.1.12.1.3": [tripleDes, 24],
  "1.2.840.113549.1.12.1.4": [tripleDes, 16],
  "1.2.840.113549.1.12.1.5": [decryptRc2, 16],
  "1.2.840.113549.1.12.1.6": [decryptRc2, 5],
};
const PBES2 = "1.2.840.113549.1.5.13";
const PBKDF2 = "1.2.840.113549.1.5.12";
/** Ciphers of PBES2, whose key comes from PBKDF2. */
const MODERN: Record<string, readonly [Cipher, keySize: number, ivSize: number]> = {
  "2.16.840.1.101.3.4.1.2": [aes, 16, 16],
  [AES_192]: [aes, 24, 16],
  "2.16.840.1.101.3.4.1.42": [aes, 32, 16],
  "1.2.840.113549.3.7": [tripleDes, 24, 8],
};
const HMAC_SHA1 = "1.2.840.113549.2.7";
const HASHES: Record<string, readonly [name: string, size: number]> = {
  [HMAC_SHA1]: ["SHA-1", 20],
  "1.2.840.113549.2.9": ["SHA-256", 32],
};

export function lookup<T>(table: Record<string, T>, id: string): T {
  if (Object.hasOwn(table, id)) return table[id]!;
  throw new Unsupported(id);
}

/** Decrypt with the algorithm that the file names. */
export async function decrypt(
  algorithm: Element,
  data: Uint8Array,
  context: Context,
): Promise<Uint8Array> {
  const [id, parameters] = sequence(algorithm, 1, 2) as [Element, Element?];
  const name = oid(id);
  const make = name === PBES2 ? modern : old(lookup(OLD, name));
  const { key, iv, cipher } = await make(
    parameters ?? malformed("Missing parameters", algorithm),
    context,
  );
  const plain = await cipher(key, iv, data, context);
  key.fill(0);
  // The password of the check can be another one than that of the contents.
  if (!plain) throw new Wrong("The password does not decrypt the contents");
  return plain;
}

interface Keyed {
  readonly key: Uint8Array;
  readonly iv: Uint8Array;
  readonly cipher: Cipher;
}

const old =
  ([cipher, keySize]: readonly [Cipher, number]) =>
  (parameters: Element, { password, iterations, native }: Context): Keyed => {
    const [first, count] = sequence(parameters, 2) as [Element, Element];
    const options: Omit<KdfOptions, "purpose" | "length"> = {
      hash: "SHA-1",
      salt: salt(first),
      iterations: iterations(count, Math.ceil(keySize / 20) + 1),
      native,
    };
    return {
      cipher,
      key: deriveKey(password, { ...options, purpose: "key", length: keySize }),
      iv: deriveKey(password, { ...options, purpose: "iv", length: 8 }),
    };
  };

async function modern(
  parameters: Element,
  { subtle, password, iterations }: Context,
): Promise<Keyed> {
  const [derivation, scheme] = sequence(parameters, 2) as [Element, Element];
  const [derivationId, options] = sequence(derivation, 1, 2) as [Element, Element?];
  if (oid(derivationId) !== PBKDF2) throw new Unsupported(oid(derivationId));
  const [cipherId, vector] = sequence(scheme, 1, 2) as [Element, Element?];
  const [cipher, keySize, ivSize] = lookup(MODERN, oid(cipherId));
  const iv = octets(vector ?? malformed("Missing iv", scheme));
  if (iv.length !== ivSize) malformed("Invalid iv", scheme);

  const [first, count, ...rest] = sequence(
    options ?? malformed("Missing parameters", derivation),
    2,
    4,
  ) as [Element, Element, ...Element[]];
  if (rest[0]?.tag === 2 && integer(rest.shift()!) !== BigInt(keySize))
    malformed("The size of the key does not match its cipher", derivation);
  const [prf, ...extra] = rest;
  if (extra.length) malformed("Unexpected field", extra[0]);
  const [hash, size] = lookup(HASHES, prf ? oid(sequence(prf, 1, 2)[0]!) : HMAC_SHA1);
  const rounds = iterations(count, Math.ceil(keySize / size));

  const secret = utf8(password ?? "");
  const imported = await subtle.importKey("raw", secret, "PBKDF2", false, ["deriveBits"]);
  secret.fill(0);
  const derived = await Result.try(() =>
    subtle.deriveBits(
      { name: "PBKDF2", hash, salt: input(salt(first)), iterations: rounds },
      imported,
      keySize * 8,
    ),
  );
  if (derived.ok) return { key: bytes(derived.value), iv, cipher };
  const cause = derived.error as Error;
  // Workers limits the iterations, and the file chose them.
  if (cause.name === "NotSupportedError")
    throw new Unsupported(PBKDF2, `This platform refuses ${rounds} iterations of PBKDF2`);
  throw cause;
}
