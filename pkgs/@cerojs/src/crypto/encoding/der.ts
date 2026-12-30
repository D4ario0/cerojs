import { concat, toBigInt } from "../../encoding/bytes.ts";

/**
 * A strict reader of DER, the binary form of certificates and keys. It throws `Malformed`, and each module that
 * uses the reader turns that into its own error.
 */
export class Malformed extends Error {}

export function malformed(message: string, element?: { readonly offset: number }): never {
  throw new Malformed(element ? `${message}, at byte ${element.offset}` : message);
}

/** `raw` and `content` share the memory of the input. */
export interface Element {
  /** The identifier byte: `0x30` for a SEQUENCE, `0xa0` for a context-specific [0]. */
  readonly tag: number;
  readonly offset: number;
  /** Header and content. */
  readonly raw: Uint8Array;
  readonly content: Uint8Array;
  /** `undefined` for a primitive. */
  readonly children?: readonly Element[];
}

const MAX_DEPTH = 32;
const MAX_ELEMENTS = 65_536;
/** An OCTET STRING made of others. */
const PIECES = 0x24;

export interface ReadOptions {
  /**
   * Also read BER, the looser form that some old programs write in `.p12` files: lengths left open or longer
   * than needed, and OCTET STRINGs in pieces. `false` by default, since a certificate has only one valid form.
   */
  readonly ber?: boolean;
}

/** Read one element that takes up all the bytes, with everything inside it. */
export function read(bytes: Uint8Array, { ber = false }: ReadOptions = {}): Element {
  let count = 0;

  function element(offset: number, limit: number, depth: number): Element {
    const fail = (message: string) => malformed(message, { offset });
    if (depth > MAX_DEPTH) fail(`More than ${MAX_DEPTH} levels`);
    if (++count > MAX_ELEMENTS) fail(`More than ${MAX_ELEMENTS} elements`);
    if (limit - offset < 2) fail("Truncated header");
    const tag = bytes[offset]!;
    const type = tag & 31;
    const constructed = (tag & 32) !== 0;
    if (type === 31) fail("Tags of several bytes are not supported");
    if (tag < 64) {
      if (type === 0 || type === 15) fail("Reserved tag");
      // EXTERNAL, EMBEDDED PDV, SEQUENCE, SET and CHARACTER STRING hold elements, and nothing else does.
      if (constructed !== [8, 11, 16, 17, 29].includes(type) && !(ber && tag === PIECES))
        fail("Wrong primitive or constructed form");
    }
    let start = offset + 2;
    let length = bytes[offset + 1]!;
    const open = length === 0x80;
    if (open && !(ber && constructed)) fail("Indefinite length");
    if (length > 0x80) {
      const size = length & 127;
      if (size === 127 || size > limit - start) fail("Truncated length");
      if (!ber && bytes[start] === 0) fail("Length with leading zeros");
      length = 0;
      for (let i = 0; i < size; i++) {
        length = length * 256 + bytes[start++]!;
        if (length > limit) fail("Truncated content");
      }
      if (!ber && length < 128) fail("Length longer than needed");
    }
    const end = open ? limit : start + length;
    if (end > limit) fail("Truncated content");
    if (!constructed) {
      const content = bytes.subarray(start, end);
      checkPrimitive(tag, content, offset, ber);
      return { tag, offset, raw: bytes.subarray(offset, end), content };
    }
    const children: Element[] = [];
    let at = start;
    // Two zeros end an open length.
    while (at < end && !(open && bytes[at] === 0 && bytes[at + 1] === 0)) {
      const child = element(at, end, depth + 1);
      if (tag === PIECES && child.tag !== 4 && child.tag !== PIECES)
        malformed("Expected a piece of an OCTET STRING", child);
      children.push(child);
      at += child.raw.length;
    }
    if (open && at + 2 > end) fail("Open length without an end");
    return {
      tag,
      offset,
      raw: bytes.subarray(offset, open ? at + 2 : at),
      content: bytes.subarray(start, at),
      children,
    };
  }

  const root = element(0, bytes.length, 0);
  if (root.raw.length !== bytes.length)
    malformed("Data after the end", { offset: root.raw.length });
  return root;
}

function checkPrimitive(tag: number, content: Uint8Array, offset: number, ber = false): void {
  const first = content[0]!;
  const { length } = content;
  const ok = (valid: boolean, what: string) => valid || malformed(`Invalid ${what}`, { offset });
  switch (tag) {
    case 1:
      ok(length === 1 && (ber || first === 0 || first === 255), "BOOLEAN");
      break;
    case 2:
    case 10:
      ok(
        length > 0 &&
          !(
            length > 1 &&
            ((first === 0 && content[1]! < 128) || (first === 255 && content[1]! >= 128))
          ),
        "INTEGER",
      );
      break;
    case 3:
      ok(
        length > 0 &&
          first < 8 &&
          (length > 1 ? ber || (content[length - 1]! & ((1 << first) - 1)) === 0 : first === 0),
        "BIT STRING",
      );
      break;
    case 5:
      ok(length === 0, "NULL");
      break;
    case 6: {
      // The limits keep the conversion to text cheap.
      let size = 0;
      let valid = length > 0 && length <= 4096 && content[length - 1]! < 128;
      for (const byte of content) {
        if ((size === 0 && byte === 128) || ++size > 128) valid = false;
        if (byte < 128) size = 0;
      }
      ok(valid, "OBJECT IDENTIFIER");
    }
  }
}

/** Read an IMPLICIT field as the primitive it stands for. */
export function implicit(field: Element, tag: number): Element {
  if (field.children) malformed("Expected a primitive", field);
  checkPrimitive(tag, field.content, field.offset);
  return { ...field, tag };
}

export const children = (element: Element): readonly Element[] =>
  element.children ?? malformed("Expected a constructed element", element);

/** The fields of a SEQUENCE that has from `min` to `max` of them. */
export function sequence(element: Element, min: number, max = min): readonly Element[] {
  const fields =
    element.tag === 0x30 ? children(element) : malformed("Expected a SEQUENCE", element);
  return fields.length >= min && fields.length <= max
    ? fields
    : malformed("Unexpected number of fields", element);
}

/** The only element inside an EXPLICIT field. */
export function explicit(element: Element, tag: number): Element {
  if (element.tag !== 0xa0 + tag || element.children?.length !== 1)
    malformed(`Expected one value in [${tag}]`, element);
  return element.children![0]!;
}

function contentOf(element: Element, tag: number, name: string): Uint8Array {
  return element.tag === tag ? element.content : malformed(`Expected ${name}`, element);
}

/** The bytes of an OCTET STRING, joined if it comes in pieces. */
export const octets = (element: Element): Uint8Array =>
  element.tag === PIECES ? pieces(element) : contentOf(element, 4, "an OCTET STRING");

export const pieces = (element: Element): Uint8Array => concat(children(element).map(octets));

/** Text of 16 bits per character, big-endian. */
export function bmpString(element: Element): string {
  const { content } = element;
  if (element.tag !== 30 || content.length % 2) malformed("Invalid BMPString", element);
  let text = "";
  for (let i = 0; i < content.length; i += 2)
    text += String.fromCharCode((content[i]! << 8) | content[i + 1]!);
  return /\p{Surrogate}/u.test(text) ? malformed("Invalid BMPString", element) : text;
}

export function bitString(element: Element): {
  readonly bytes: Uint8Array;
  readonly unusedBits: number;
} {
  const content = contentOf(element, 3, "a BIT STRING");
  return { bytes: content.subarray(1), unusedBits: content[0]! };
}

/** The bytes of an INTEGER that is not negative, without the zero that marks its sign. */
export function unsigned(element: Element): Uint8Array {
  const content = contentOf(element, 2, "an INTEGER");
  if (content[0]! >= 128) malformed("Expected an INTEGER that is not negative", element);
  return content.length > 1 && content[0] === 0 ? content.subarray(1) : content;
}

/** Up to 16 KB, since writing a bigint in decimal gets slow. */
export function integer(element: Element): bigint {
  const magnitude = unsigned(element);
  return magnitude.length <= 16_384 ? toBigInt(magnitude) : malformed("INTEGER too large", element);
}

/** An OBJECT IDENTIFIER as text, such as `"2.5.4.3"`. */
export function oid(element: Element): string {
  const arcs: bigint[] = [];
  let value = 0n;
  for (const byte of contentOf(element, 6, "an OBJECT IDENTIFIER")) {
    value = (value << 7n) | BigInt(byte & 127);
    if (byte >= 128) continue;
    if (arcs.length === 0) {
      arcs.push(value < 40n ? 0n : value < 80n ? 1n : 2n);
      value -= arcs[0]! * 40n;
    }
    arcs.push(value);
    value = 0n;
  }
  return arcs.join(".");
}

/** Write one element. */
export function write(tag: number, ...content: readonly Uint8Array[]): Uint8Array<ArrayBuffer> {
  const body = concat(content);
  const size: number[] = [];
  for (let n = body.length; n > 0; n = Math.floor(n / 256)) size.unshift(n % 256);
  return concat([
    Uint8Array.from(body.length < 128 ? [tag, body.length] : [tag, 0x80 | size.length, ...size]),
    body,
  ]);
}
