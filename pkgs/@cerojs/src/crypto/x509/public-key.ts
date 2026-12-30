import {
  bitString,
  explicit,
  integer,
  malformed,
  oid,
  read,
  sequence,
  unsigned,
  type Element,
} from "../encoding/der.ts";
import type { HashName, PssParameters, PublicKey } from "./types.ts";

const CURVES: Record<string, readonly ["P-256" | "P-384" | "P-521", size: number]> = {
  "1.2.840.10045.3.1.7": ["P-256", 32],
  "1.3.132.0.34": ["P-384", 48],
  "1.3.132.0.35": ["P-521", 66],
};
const HASHES: Record<string, HashName> = {
  "1.3.14.3.2.26": "SHA-1",
  "2.16.840.1.101.3.4.2.1": "SHA-256",
  "2.16.840.1.101.3.4.2.2": "SHA-384",
  "2.16.840.1.101.3.4.2.3": "SHA-512",
};
const MGF1 = "1.2.840.113549.1.1.8";

const lookup = <T>(table: Record<string, T>, id: string): T | undefined =>
  Object.hasOwn(table, id) ? table[id] : undefined;

function hash(element: Element): HashName | undefined {
  const [id, parameters] = sequence(element, 1, 2);
  if (parameters && parameters.tag !== 5) malformed("Unexpected parameters of a hash", parameters);
  return lookup(HASHES, oid(id!));
}

/**
 * `undefined` when the parameters name an unsupported algorithm. A missing field gets its default from RFC
 * 4055.
 */
export function pss(element: Element): PssParameters | undefined {
  let digest: HashName | undefined = "SHA-1";
  let mgfHash: HashName | undefined = "SHA-1";
  let saltLength = 20;
  let last = -1;
  for (const field of sequence(element, 0, 4)) {
    const tag = field.tag - 0xa0;
    if (tag <= last || tag > 3) malformed("Invalid RSA-PSS parameters", field);
    last = tag;
    const value = explicit(field, tag);
    if (tag === 0) digest = hash(value);
    if (tag === 1) {
      const [id, inner] = sequence(value, 2) as [Element, Element];
      mgfHash = oid(id) === MGF1 ? hash(inner) : undefined;
    }
    if (tag === 2) {
      const length = integer(value);
      saltLength =
        length <= 1024n ? Number(length) : malformed("Invalid RSA-PSS salt length", value);
    }
    if (tag === 3 && integer(value) !== 1n) malformed("Invalid RSA-PSS trailer", value);
  }
  return digest && mgfHash && { hash: digest, mgfHash, saltLength };
}

function rsa(bytes: Uint8Array) {
  const root = read(bytes);
  const [modulus, exponent] = sequence(root, 2).map(unsigned) as [Uint8Array, Uint8Array];
  const odd = (exponent.at(-1)! & 1) === 1;
  if (
    modulus[0] === 0 ||
    modulus.length > 2048 ||
    !odd ||
    exponent.length > modulus.length ||
    (exponent.length === 1 && exponent[0] === 1)
  )
    malformed("Invalid RSA key", root);
  return { modulus, exponent };
}

/** Read a SubjectPublicKeyInfo. The key is `undefined` when its algorithm is not supported. */
export function publicKey(spki: Element): { algorithm: string; key: PublicKey | undefined } {
  const [identifier, bits] = sequence(spki, 2) as [Element, Element];
  const [id, parameters] = sequence(identifier, 1, 2);
  const { bytes, unusedBits } = bitString(bits);
  const algorithm = oid(id!);
  const none = () => parameters && malformed("Unexpected parameters of a key", parameters);
  const key = ((): PublicKey | undefined => {
    switch (algorithm) {
      case "1.2.840.113549.1.1.1":
        if (parameters && parameters.tag !== 5)
          malformed("Unexpected parameters of a key", parameters);
        return { type: "RSA", ...rsa(bytes) };
      case "1.2.840.113549.1.1.10": {
        const limits = parameters && pss(parameters);
        return parameters && !limits
          ? undefined
          : { type: "RSA-PSS", ...rsa(bytes), ...(limits && { parameters: limits }) };
      }
      case "1.2.840.10045.2.1": {
        const curve = parameters?.tag === 6 ? lookup(CURVES, oid(parameters)) : undefined;
        if (!curve) return undefined;
        const [name, size] = curve;
        const valid =
          bytes[0] === 4
            ? bytes.length === 1 + 2 * size
            : (bytes[0] === 2 || bytes[0] === 3) && bytes.length === 1 + size;
        return valid
          ? { type: "EC", curve: name, point: bytes }
          : malformed("Invalid EC point", bits);
      }
      case "1.3.101.110":
      case "1.3.101.112":
        none();
        if (bytes.length !== 32) malformed("Expected a key of 32 bytes", bits);
        return { type: algorithm === "1.3.101.112" ? "Ed25519" : "X25519", key: bytes };
      default:
        return undefined;
    }
  })();
  if (key && unusedBits) malformed("Expected a key in whole bytes", bits);
  return { algorithm, key };
}
