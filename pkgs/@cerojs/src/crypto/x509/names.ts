import { encodeHex } from "../../_internal/codec.ts";
import {
  bmpString,
  children,
  explicit,
  implicit,
  malformed,
  oid,
  sequence,
  type Element,
} from "../encoding/der.ts";
import { format, formatNetwork, fromBytes, fromMaskBytes } from "../../net/ip.ts";
import { decode } from "../../encoding/utf8.ts";
import type { GeneralName } from "./types.ts";

const ATTRIBUTES: Record<string, string> = {
  "2.5.4.3": "CN",
  "2.5.4.6": "C",
  "2.5.4.7": "L",
  "2.5.4.8": "ST",
  "2.5.4.9": "STREET",
  "2.5.4.10": "O",
  "2.5.4.11": "OU",
  "0.9.2342.19200300.100.1.1": "UID",
  "0.9.2342.19200300.100.1.25": "DC",
};

function text(element: Element): string | undefined {
  const { tag, content } = element;
  // Teletex strings are in practice Latin-1.
  if (tag === 20) return Array.from(content, (byte) => String.fromCharCode(byte)).join("");
  if (tag === 30) return bmpString(element);
  return [12, 18, 19, 22].includes(tag) ? utf8(element) : undefined;
}

function utf8(element: Element): string {
  const decoded = decode(element.content, { keepBom: true });
  return decoded.ok ? decoded.value : malformed("Invalid UTF-8", element);
}

const escape = (value: string): string =>
  value.replace(
    /^[ #]| $|[,+="\\<>;]|[\x00-\x1f\x7f]/g,
    (char) =>
      `\\${char < " " || char === "\x7f" ? encodeHex(Uint8Array.of(char.charCodeAt(0))) : char}`,
  );

/** A distinguished name as in RFC 2253. */
export function distinguishedName(name: Element): string {
  return sequence(name, 0, Infinity)
    .map((set) => {
      if (set.tag !== 0x31 || children(set).length === 0) malformed("Invalid name", set);
      return children(set)
        .map((attribute) => {
          const [type, value] = sequence(attribute, 2) as [Element, Element];
          const id = oid(type);
          const label = Object.hasOwn(ATTRIBUTES, id) ? ATTRIBUTES[id] : undefined;
          const known = label && text(value);
          return known === undefined || label === undefined
            ? `${id}=#${encodeHex(value.raw)}`
            : `${label}=${escape(known)}`;
        })
        .join("+");
    })
    .reverse()
    .join(",");
}

export function ascii(element: Element): string {
  if (element.children || element.content.some((byte) => byte >= 128))
    malformed("Expected ASCII", element);
  return utf8(element);
}

function address(element: Element, network: boolean): string {
  const bytes = new Uint8Array(element.content);
  // Some CAs leave bits set outside of the mask.
  const half = bytes.length / 2;
  if (network) for (let i = 0; i < half; i++) bytes[i]! &= bytes[half + i] ?? 0;
  const result = network ? fromMaskBytes(bytes).map(formatNetwork) : fromBytes(bytes).map(format);
  return result.ok ? result.value : malformed("Invalid IP address", element);
}

/** Set `network` for name constraints, where an IP address has a mask. */
export function generalName(element: Element, network = false): GeneralName {
  switch (element.tag) {
    case 0xa0: {
      const [type, value, ...rest] = children(element);
      if (!type || !value || rest.length) malformed("Invalid otherName", element);
      return { type: "other", oid: oid(type!), value: explicit(value!, 0).raw };
    }
    case 0x81:
      return { type: "email", value: ascii(element) };
    case 0x82:
      return { type: "dns", value: ascii(element) };
    case 0x86:
      return { type: "uri", value: ascii(element) };
    case 0x87:
      return { type: "ip", value: address(element, network) };
    case 0x88:
      return { type: "registeredId", value: oid(implicit(element, 6)) };
    case 0xa4: {
      const name = explicit(element, 4);
      return { type: "directory", value: distinguishedName(name), der: name.raw };
    }
    case 0xa3:
    case 0xa5:
      return { type: "unsupported", der: element.raw };
    default:
      return malformed("Unknown kind of name", element);
  }
}
