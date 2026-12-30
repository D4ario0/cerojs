/** The binary messages of DNS (RFC 1035), as DNS over HTTPS sends them. Only what a client needs. */
import type { DomainName } from "../host.ts";
import type { DnsRecord, RecordType } from "./index.ts";

const TYPES: Record<RecordType, number> = {
  A: 1,
  NS: 2,
  CNAME: 5,
  SOA: 6,
  PTR: 12,
  MX: 15,
  TXT: 16,
  AAAA: 28,
  SRV: 33,
  CAA: 257,
};

/** Encode a query. The message id is 0, so equal queries give equal URLs, which caches can reuse. */
export function encodeQuery(name: DomainName, type: RecordType): Uint8Array<ArrayBuffer> {
  const labels = name.replace(/\.$/, "").split(".");
  const code = TYPES[type];
  return Uint8Array.from([
    0,
    0,
    1,
    0,
    0,
    1,
    0,
    0,
    0,
    0,
    0,
    0, // recursion desired, one question
    ...labels.flatMap((label) => [
      label.length,
      ...Array.from(label, (char) => char.charCodeAt(0)),
    ]),
    0,
    code >> 8,
    code & 255,
    0,
    1,
  ]);
}

/** Decode an answer and return its records of `type`. Throws if the message is invalid. */
export function decodeAnswer(
  bytes: Uint8Array,
  type: RecordType,
): { readonly code: number; readonly records: DnsRecord[] } {
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  const flags = view.getUint16(2);
  if (!(flags & 0x8000)) throw new Error("not a DNS answer");
  if (flags & 0x0200) throw new Error("the answer was cut");

  let at = 12;
  const u8 = () => view.getUint8(at++);
  const u16 = () => view.getUint16((at += 2) - 2);
  const u32 = () => view.getUint32((at += 4) - 4);
  const take = (length: number) => {
    if (at + length > bytes.length) throw new Error("the answer ends too early");
    return bytes.slice(at, (at += length));
  };
  const text = (length: number) => new TextDecoder().decode(take(length));
  const name = () => {
    const [value, next] = readName(view, at);
    at = next;
    return value;
  };

  const read = (end: number): DnsRecord => {
    switch (type) {
      case "A":
        return { type, address: { version: 4, bytes: take(4) } };
      case "AAAA":
        return { type, address: { version: 6, bytes: take(16) } };
      case "CNAME":
      case "NS":
      case "PTR":
        return { type, name: name() };
      case "MX":
        return { type, priority: u16(), exchange: name() };
      case "SRV":
        return { type, priority: u16(), weight: u16(), port: u16(), target: name() };
      case "SOA":
        return {
          type,
          primary: name(),
          admin: name(),
          serial: u32(),
          refresh: u32(),
          retry: u32(),
          expire: u32(),
          minimumTtl: u32(),
        };
      case "CAA":
        return { type, critical: (u8() & 128) !== 0, tag: text(u8()), value: text(end - at) };
      case "TXT": {
        const chunks: string[] = [];
        while (at < end) chunks.push(text(u8()));
        return { type, chunks };
      }
    }
  };

  const records: DnsRecord[] = [];
  const questions = view.getUint16(4);
  const answers = view.getUint16(6);
  for (let i = 0; i < questions; i++) {
    name();
    at += 4;
  }
  for (let i = 0; i < answers; i++) {
    name();
    const code = u16();
    at += 6; // class and TTL
    const length = u16();
    const end = at + length;
    // The answer for an alias also has `CNAME` records, so keep only the requested type.
    if (code === TYPES[type]) {
      records.push(read(end));
      if (at !== end) throw new Error("a record has the wrong length");
    }
    at = end;
  }
  return { code: flags & 15, records };
}

/** Read a name and return it with the offset after it. A name can end with a pointer to an earlier name. */
function readName(view: DataView, start: number): [name: string, next: number] {
  let at = start;
  let next: number | undefined;
  let before = start;
  let size = 0;
  const labels: string[] = [];
  for (;;) {
    const length = view.getUint8(at++);
    if (length === 0) break;
    if (length >= 0xc0) {
      const to = ((length & 63) << 8) | view.getUint8(at++);
      next ??= at;
      // Only backwards, or a name could point to itself forever.
      if (to >= before) throw new Error("a name points forward");
      at = before = to;
      continue;
    }
    size += length + 1;
    if (length > 63 || size > 254) throw new Error("a name is too long");
    let label = "";
    for (let i = 0; i < length; i++) label += escape(view.getUint8(at++));
    labels.push(label);
  }
  return [labels.join(".").toLowerCase() || ".", next ?? at];
}

/** Convert a label byte to text. Escape a dot inside a label, so that it does not look like a label separator. */
function escape(byte: number): string {
  if (byte < 0x21 || byte > 0x7e) return `\\${String(byte).padStart(3, "0")}`;
  return (byte === 0x2e || byte === 0x5c ? "\\" : "") + String.fromCharCode(byte);
}
