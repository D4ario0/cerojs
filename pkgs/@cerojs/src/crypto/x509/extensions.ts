import {
  bitString,
  children,
  explicit,
  implicit,
  integer,
  malformed,
  octets,
  oid,
  read,
  sequence,
  type Element,
} from "../encoding/der.ts";
import { ascii, generalName } from "./names.ts";
import type { DistributionPoint, Extension, GeneralName, KnownExtensions } from "./types.ts";

export const usages = [
  "digitalSignature",
  "nonRepudiation",
  "keyEncipherment",
  "dataEncipherment",
  "keyAgreement",
  "keyCertSign",
  "cRLSign",
  "encipherOnly",
  "decipherOnly",
] as const;

export const reasons = [
  "unused",
  "keyCompromise",
  "cACompromise",
  "affiliationChanged",
  "superseded",
  "cessationOfOperation",
  "certificateHold",
  "privilegeWithdrawn",
  "aACompromise",
] as const;

type Mutable<T> = { -readonly [K in keyof T]: T[K] };

const items = (element: Element) => sequence(element, 1, Infinity);
const names = (element: Element): GeneralName[] =>
  children(element).map((name) => generalName(name));

/** The names of the bits that are set. DER leaves out the zeros at the end, so the last bit is always one. */
function namedBits<T extends string>(element: Element, labels: readonly T[]): T[] {
  const { bytes, unusedBits } = bitString(element);
  const count = bytes.length * 8 - unusedBits;
  if (count < 1 || count > labels.length || !(bytes.at(-1)! & (1 << unusedBits)))
    malformed("Invalid named bits", element);
  return labels.filter((_, i) => (bytes[i >> 3]! & (128 >> (i % 8))) !== 0);
}

/** Fields with a tag each, in increasing order. */
function tagged(element: Element, tags: readonly number[], min = 0): readonly Element[] {
  let last = -1;
  const fields = sequence(element, min, tags.length);
  for (const field of fields) {
    const at = tags.indexOf(field.tag);
    if (at <= last) malformed("Unexpected field", field);
    last = at;
  }
  return fields;
}

function distributionPoint(item: Element): DistributionPoint {
  const point: Mutable<DistributionPoint> = {};
  for (const field of tagged(item, [0xa0, 0x81, 0xa2])) {
    if (field.tag === 0x81) point.reasons = namedBits(implicit(field, 3), reasons);
    else if (field.tag === 0xa2) point.crlIssuer = names(field);
    else {
      const name = explicit(field, 0);
      if (name.tag === 0xa0) point.fullName = names(name);
      else if (name.tag === 0xa1) {
        point.relativeName = new Uint8Array(name.raw);
        point.relativeName[0] = 0x31; // a SET, before its IMPLICIT tag
      } else malformed("Invalid name of a distribution point", name);
    }
  }
  return point;
}

function subtrees(field: Element): GeneralName[] {
  const list = children(field).map((subtree) => {
    const [base, minimum, ...rest] = sequence(subtree, 1, 3);
    // RFC 5280 wants a minimum of zero, which DER leaves out and some CAs write, and no maximum.
    if (
      rest.length ||
      (minimum && (minimum.tag !== 0x80 || minimum.content.some((byte) => byte !== 0)))
    )
      malformed("Unsupported limits of a subtree", subtree);
    return generalName(base!, true);
  });
  return list.length ? list : malformed("Empty name constraints", field);
}

/** How to read each extension into its field, by OID. */
const readers: Record<string, (root: Element) => KnownExtensions> = {
  "2.5.29.14": (root) => ({ subjectKeyId: octets(root) }),
  "2.5.29.15": (root) => ({ keyUsage: namedBits(root, usages) }),
  "2.5.29.17": (root) => ({ subjectAltName: items(root).map((name) => generalName(name)) }),
  "2.5.29.18": (root) => ({ issuerAltName: items(root).map((name) => generalName(name)) }),
  "2.5.29.19": (root) => {
    const fields = [...sequence(root, 0, 2)];
    const ca = fields[0]?.tag === 1 && fields.shift()!.content[0] === 255;
    if (fields.length === 0) return { basicConstraints: { ca } };
    const pathLength = integer(fields[0]!);
    if (fields.length > 1 || pathLength > 0x7fffffffn) malformed("Invalid BasicConstraints", root);
    return { basicConstraints: { ca, pathLength: Number(pathLength) } };
  },
  "2.5.29.30": (root) => {
    const constraints: { permitted: GeneralName[]; excluded: GeneralName[] } = {
      permitted: [],
      excluded: [],
    };
    for (const field of tagged(root, [0xa0, 0xa1], 1))
      constraints[field.tag === 0xa0 ? "permitted" : "excluded"] = subtrees(field);
    return { nameConstraints: constraints };
  },
  "2.5.29.31": (root) => ({ crlDistributionPoints: items(root).map(distributionPoint) }),
  "2.5.29.32": (root) => ({
    policies: items(root).map((item) => {
      const [id, qualifiers] = sequence(item, 1, 2);
      const cps: string[] = [];
      for (const qualifier of qualifiers ? items(qualifiers) : []) {
        const [kind, value] = sequence(qualifier, 1, 2);
        if (oid(kind!) === "1.3.6.1.5.5.7.2.1" && value?.tag === 22) cps.push(ascii(value));
      }
      return { oid: oid(id!), cps };
    }),
  }),
  "2.5.29.35": (root) => {
    const id: Mutable<NonNullable<KnownExtensions["authorityKeyId"]>> = {};
    for (const field of tagged(root, [0x80, 0xa1, 0x82])) {
      if (field.tag === 0x80) id.keyId = field.content;
      else if (field.tag === 0xa1) id.issuer = names(field);
      else id.serialNumber = integer(implicit(field, 2)).toString();
    }
    return { authorityKeyId: id };
  },
  "2.5.29.37": (root) => ({ extendedKeyUsage: items(root).map(oid) }),
  "1.3.6.1.5.5.7.1.1": (root) => {
    const access: { ocsp: string[]; caIssuers: string[] } = { ocsp: [], caIssuers: [] };
    for (const item of items(root)) {
      const [method, location] = sequence(item, 2) as [Element, Element];
      const kind = oid(method);
      const name = generalName(location);
      if (name.type !== "uri") continue;
      if (kind === "1.3.6.1.5.5.7.48.1") access.ocsp.push(name.value);
      if (kind === "1.3.6.1.5.5.7.48.2") access.caIssuers.push(name.value);
    }
    return { authorityInfoAccess: access };
  },
  "1.3.6.1.5.5.7.1.3": (root) => ({
    qcStatements: items(root).map((item) => {
      const [id, info] = sequence(item, 1, 2);
      return { oid: oid(id!), ...(info && { info: info.raw }) };
    }),
  }),
};

/** Read the ones we know into fields, and list the critical ones we do not. */
export function known(
  extensions: readonly Extension[],
): KnownExtensions & { unhandledCritical: string[] } {
  const out: KnownExtensions & { unhandledCritical: string[] } = { unhandledCritical: [] };
  const seen = new Set<string>();
  for (const { oid: id, critical, value } of extensions) {
    if (seen.has(id)) malformed(`The extension ${id} is repeated`);
    seen.add(id);
    const root = read(value);
    if (Object.hasOwn(readers, id)) Object.assign(out, readers[id]!(root));
    else if (critical) out.unhandledCritical.push(id);
  }
  return out;
}
