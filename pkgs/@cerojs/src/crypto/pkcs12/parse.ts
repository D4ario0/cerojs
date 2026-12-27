import { input, reveal } from "../../_internal/crypto.ts";
import type { NativeOptions } from "../../_internal/node-crypto.ts";
import type { Redacted } from "../../logging/redacted.ts";
import { Result, type AsyncResult } from "../../result.ts";
import {
  bmpString,
  children,
  explicit,
  integer,
  malformed,
  Malformed,
  octets,
  oid,
  pieces,
  read,
  sequence,
  unsigned,
  type Element,
} from "../encoding/der.ts";
import { deriveKey } from "../legacy/pkcs12-kdf.ts";
import * as WebCrypto from "../web-crypto.ts";
import { decrypt, lookup, salt, Unsupported, workLimit, Wrong, type Context } from "./decrypt.ts";
import { CryptoError, UnsupportedAlgorithm } from "../errors.ts";
import { InvalidPkcs12, WrongPassword } from "./errors.ts";

interface Attributes {
  /** The name that programs show for it. */
  readonly friendlyName?: string;
  /** The same bytes in a key and its certificate, when the program that made the file wrote them. */
  readonly localKeyId?: Uint8Array;
}

/** A private key of the file. */
export interface Key extends Attributes {
  /** For `KeyFormat.decode(key.pkcs8, "pkcs8", ...)`. It is a secret: clear it with `fill(0)` when you are done. */
  readonly pkcs8: Uint8Array<ArrayBuffer>;
  /** For RSA, to find its certificate: compare it with the `publicKey` of `X509.parse`. */
  readonly publicKey?: {
    readonly type: "RSA";
    readonly modulus: Uint8Array;
    readonly exponent: Uint8Array;
  };
}

/** A certificate of the file. */
export interface Certificate extends Attributes {
  /** For `X509.parse`. */
  readonly der: Uint8Array<ArrayBuffer>;
}

/** Everything in the file, in its order. */
export interface Contents {
  readonly keys: readonly Key[];
  readonly certificates: readonly Certificate[];
}

/** `native` is for 3DES and SHA. PBKDF2, AES and HMAC always run on Web Crypto. */
export interface Options extends NativeOptions {
  /** Use this instead of `globalThis.crypto`. */
  readonly provider?: Crypto;
}

const MAX_SIZE = 16 * 1024 * 1024;
const DATA = "1.2.840.113549.1.7.1";
const ENCRYPTED_DATA = "1.2.840.113549.1.7.6";
const X509_CERTIFICATE = "1.2.840.113549.1.9.22.1";
const FRIENDLY_NAME = "1.2.840.113549.1.9.20";
const LOCAL_KEY_ID = "1.2.840.113549.1.9.21";
const BAG = "1.2.840.113549.1.12.10.1.";
const MAC_HASHES: Record<string, readonly ["SHA-1" | "SHA-256", size: number]> = {
  "1.3.14.3.2.26": ["SHA-1", 20],
  "2.16.840.1.101.3.4.2.1": ["SHA-256", 32],
};

const ber = (bytes: Uint8Array) => read(bytes, { ber: true });

/** Something with its type before it. */
function typed(element: Element): { type: string; value: Element } {
  const [type, value] = sequence(element, 2) as [Element, Element];
  return { type: oid(type), value: explicit(value, 0) };
}

/** Check the password against the MAC, before decrypting or reading anything inside. */
async function authenticate(file: Element, context: Context): Promise<Uint8Array> {
  const [version, content, mac] = sequence(file, 2, 3) as [Element, Element, Element?];
  if (integer(version) !== 3n) malformed("Expected version 3", version);
  const { type, value } = typed(content);
  if (type !== DATA) throw new Unsupported(type);
  const data = octets(value);

  const [digest, macSalt, count] = sequence(mac ?? malformed("It has no password check"), 2, 3) as [
    Element,
    Element,
    Element?,
  ];
  const [algorithm, expected] = sequence(digest, 2) as [Element, Element];
  const [hash, length] = lookup(MAC_HASHES, oid(sequence(algorithm, 1, 2)[0]!));
  const tag = octets(expected);
  if (tag.length !== length) malformed("Invalid MAC", expected);
  const iterations = count ? context.iterations(count, 1) : 1;
  const key = deriveKey(context.password, {
    hash,
    purpose: "mac",
    salt: salt(macSalt),
    iterations,
    length,
    native: context.native,
  });
  const imported = await context.subtle.importKey("raw", key, { name: "HMAC", hash }, false, [
    "verify",
  ]);
  key.fill(0);
  if (!(await context.subtle.verify("HMAC", imported, input(tag), input(data))))
    throw new Wrong("Wrong password, or the file is damaged");
  return data;
}

function attributes(set: Element | undefined): Attributes {
  const out: { friendlyName?: string; localKeyId?: Uint8Array } = {};
  for (const attribute of set ? children(set) : []) {
    const [id, values] = sequence(attribute, 2) as [Element, Element];
    const name = oid(id);
    if (name !== FRIENDLY_NAME && name !== LOCAL_KEY_ID) continue;
    const [value, ...rest] = children(values);
    if (!value || rest.length) malformed("Expected one value", values);
    if (name === FRIENDLY_NAME) out.friendlyName = bmpString(value!);
    else out.localKeyId = new Uint8Array(octets(value!));
  }
  return out;
}

/** The public half of an RSA key. Copies, so clearing the key leaves them. */
function rsaPublicKey(pkcs8: Uint8Array): Key["publicKey"] {
  const result = Result.try(() => {
    const [, algorithm, key] = sequence(read(pkcs8), 3, 5) as [Element, Element, Element];
    if (oid(sequence(algorithm, 1, 2)[0]!) !== "1.2.840.113549.1.1.1") return undefined;
    const [, modulus, exponent] = sequence(read(octets(key)), 9, 10) as [Element, Element, Element];
    return {
      type: "RSA" as const,
      modulus: new Uint8Array(unsigned(modulus)),
      exponent: new Uint8Array(unsigned(exponent)),
    };
  });
  // Whether the key is any good is for whoever imports it to say.
  return result.ok ? result.value : undefined;
}

interface Found {
  readonly keys: Key[];
  readonly certificates: Certificate[];
}

async function readBags(bags: Element, found: Found, context: Context, depth = 0): Promise<void> {
  if (depth > 4) malformed("Too many levels of bags", bags);
  for (const bag of sequence(bags, 0, Infinity)) {
    const [id, wrapped, set] = sequence(bag, 2, 3) as [Element, Element, Element?];
    const value = explicit(wrapped, 0);
    const extra = attributes(set);
    const addKey = (pkcs8: Uint8Array<ArrayBuffer>) => {
      const publicKey = rsaPublicKey(pkcs8);
      found.keys.push({ pkcs8, ...(publicKey && { publicKey }), ...extra });
    };
    switch (oid(id)) {
      case `${BAG}1`:
        addKey(new Uint8Array(value.raw));
        break;
      case `${BAG}2`: {
        const [algorithm, encrypted] = sequence(value, 2) as [Element, Element];
        addKey(input(await decrypt(algorithm, octets(encrypted), context)));
        break;
      }
      case `${BAG}3`: {
        const certificate = typed(value);
        if (certificate.type !== X509_CERTIFICATE) throw new Unsupported(certificate.type);
        found.certificates.push({ der: new Uint8Array(octets(certificate.value)), ...extra });
        break;
      }
      case `${BAG}6`:
        await readBags(value, found, context, depth + 1);
      // Revocation lists and other secrets are skipped.
    }
  }
}

async function readContents(data: Uint8Array, found: Found, context: Context): Promise<void> {
  for (const part of sequence(ber(data), 0, Infinity)) {
    const { type, value } = typed(part);
    if (type === DATA) await readBags(ber(octets(value)), found, context);
    else if (type === ENCRYPTED_DATA) {
      const [version, encrypted] = sequence(value, 2) as [Element, Element];
      if (integer(version) !== 0n) malformed("Expected version 0", version);
      const [inner, algorithm, content] = sequence(encrypted, 3) as [Element, Element, Element];
      if (oid(inner) !== DATA) throw new Unsupported(oid(inner));
      if (content.tag !== 0x80 && content.tag !== 0xa0)
        malformed("Expected encrypted content", content);
      const plain = await decrypt(
        algorithm,
        content.tag === 0x80 ? content.content : pieces(content),
        context,
      );
      const bags = await Result.try(() => readBags(ber(plain), found, context));
      plain.fill(0);
      if (!bags.ok) throw bags.error;
    } else throw new Unsupported(type);
  }
}

/**
 * Open a `.p12` or `.pfx` file, and give every key and certificate in it, in order. It checks the password
 * before it reads or decrypts anything. It does not choose a key, or check the certificates.
 *
 * @param password - Plain or `Redacted`. `null` is for a file without one, which is not the same as `""`.
 */
export function parse(
  file: Uint8Array,
  password: string | Redacted<string> | null,
  options: Options = {},
): AsyncResult<Contents, WrongPassword | InvalidPkcs12 | UnsupportedAlgorithm | CryptoError> {
  return Result.gen(async function* () {
    const { subtle } = yield* WebCrypto.get(options.provider);
    const context: Context = {
      subtle,
      password: password === null ? null : reveal(password),
      iterations: workLimit(),
      native: options.native,
    };
    const found: Found = { keys: [], certificates: [] };
    const result = await Result.try(async () => {
      if (file.length > MAX_SIZE) malformed(`It is larger than ${MAX_SIZE} bytes`);
      await readContents(await authenticate(ber(file), context), found, context);
    });
    if (result.ok) return found as Contents;
    for (const { pkcs8 } of found.keys) pkcs8.fill(0);
    const cause: unknown = result.error;
    if (cause instanceof Malformed)
      return yield* InvalidPkcs12.make({ message: cause.message, cause });
    if (cause instanceof Unsupported)
      return yield* UnsupportedAlgorithm.make({ oid: cause.oid, message: cause.message });
    if (cause instanceof Wrong) return yield* WrongPassword.make({ message: cause.message });
    return yield* CryptoError.make({
      operation: "Pkcs12.parse",
      message: "Pkcs12.parse: Web Crypto refused the call",
      cause,
    });
  });
}
