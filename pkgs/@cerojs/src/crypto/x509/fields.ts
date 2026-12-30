import {
  bitString,
  explicit,
  implicit,
  integer,
  malformed,
  octets,
  oid,
  sequence,
  type Element,
} from "../encoding/der.ts";
import type { Extension } from "./types.ts";

/** The parts of a certificate, before reading what is in its names, its key and its extensions. */
export interface Fields {
  readonly version: number;
  readonly serialNumber: bigint;
  readonly issuerDer: Uint8Array;
  readonly subjectDer: Uint8Array;
  readonly notBefore: number;
  readonly notAfter: number;
  readonly signatureAlgorithm: string;
  readonly signatureParameters?: Uint8Array;
  readonly signature: Uint8Array;
  readonly tbs: Uint8Array;
  readonly spki: Uint8Array;
  readonly extensions: readonly Extension[];
}

/** Unix seconds. RFC 5280 only allows UTC with seconds. */
function time(element: Element): number {
  const text = String.fromCharCode(...element.content.subarray(0, 16));
  const match = (
    element.tag === 23
      ? /^()(\d\d)(\d\d)(\d\d)(\d\d)(\d\d)(\d\d)Z$/
      : element.tag === 24
        ? /^(\d\d)(\d\d)(\d\d)(\d\d)(\d\d)(\d\d)(\d\d)Z$/
        : /$^/
  ).exec(text);
  if (!match) return malformed("Invalid date", element);
  const [, century, year, month, day, hour, minute, second] = match;
  const iso = `${century || (Number(year) < 50 ? "20" : "19")}${year}-${month}-${day}T${hour}:${minute}:${second}.000Z`;
  const date = new Date(iso);
  // `Date` turns February 30 into March.
  return Number.isNaN(date.getTime()) || date.toISOString() !== iso
    ? malformed("Invalid date", element)
    : date.getTime() / 1000;
}

function extension(entry: Element): Extension {
  const [id, ...rest] = sequence(entry, 2, 3) as [Element, ...Element[]];
  const critical = rest.length === 2;
  // DER leaves the flag out when it is false.
  if (critical && !(rest[0]!.tag === 1 && rest[0]!.content[0] === 255))
    malformed("Invalid critical flag", rest[0]);
  return { oid: oid(id), critical, value: octets(rest.at(-1)!) };
}

/** Split a certificate into its parts with the cerojs DER reader. */
export function fromDer(root: Element): Fields {
  const [tbs, algorithm, bits] = sequence(root, 3) as [Element, Element, Element];
  const [id, parameters] = sequence(algorithm, 1, 2);
  const { bytes: signature, unusedBits } = bitString(bits);
  if (signature.length === 0 || unusedBits) malformed("Invalid signature", bits);

  const fields = [...sequence(tbs, 6, 10)];
  const version = fields[0]!.tag === 0xa0 ? Number(integer(explicit(fields.shift()!, 0))) + 1 : 1;
  // Version 1 is the default, which DER leaves out.
  if (version > 3 || (version === 1 && tbs.children![0]!.tag === 0xa0) || fields.length < 6)
    malformed("Invalid version or missing fields", tbs);
  const [serial, inner, issuer, validity, subject, spki, ...optional] = fields as [
    Element,
    Element,
    Element,
    Element,
    Element,
    Element,
    ...Element[],
  ];
  if (
    inner.raw.length !== algorithm.raw.length ||
    inner.raw.some((byte, i) => byte !== algorithm.raw[i])
  )
    malformed("The two signature algorithms differ", inner);
  const [from, to] = sequence(validity, 2) as [Element, Element];
  // Unique ids of the issuer and the subject, which nobody uses.
  for (const tag of [0x81, 0x82])
    if (version > 1 && optional[0]?.tag === tag) implicit(optional.shift()!, 3);
  const list =
    version === 3 && optional[0]?.tag === 0xa3
      ? sequence(explicit(optional.shift()!, 3), 1, Infinity)
      : [];
  if (optional.length) malformed("Unexpected field", optional[0]);

  return {
    version,
    serialNumber: integer(serial),
    issuerDer: issuer.raw,
    subjectDer: subject.raw,
    notBefore: time(from),
    notAfter: time(to),
    signatureAlgorithm: oid(id!),
    ...(parameters && { signatureParameters: parameters.raw }),
    signature,
    tbs: tbs.raw,
    spki: spki.raw,
    extensions: list.map(extension),
  };
}
