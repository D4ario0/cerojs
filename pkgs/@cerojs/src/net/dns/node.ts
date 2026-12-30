/**
 * Look up DNS records with `node:dns`, which uses the DNS servers of the machine by default.
 *
 * Use it for names that exist only inside your network, which a public DNS server does not know.
 * @module
 */

import { Result } from "../../result.ts";
import { parse } from "../ip.ts";
import { failed, notFound } from "./errors.ts";
import type { DomainName } from "../host.ts";
import type { DnsRecord, RecordOf, RecordType, Resolver } from "./index.ts";

/** The part of `node:dns/promises` that the adapter uses. A `Resolver` of `node:dns` has it too. */
export interface NodeDns {
  resolve(name: string, type: string): Promise<unknown>;
}

const NOT_FOUND = new Set(["ENOTFOUND", "ENODATA"]);
const TEMPORARY = new Set(["ETIMEOUT", "ESERVFAIL", "ECONNREFUSED"]);

/**
 * A `Resolver` that uses the object you pass: `node:dns/promises` or one of its `Resolver` instances. The adapter
 * adds no timeout or retry, so set them on a `new dns.Resolver()`. A `DnsError` is `temporary` for the codes
 * `ETIMEOUT`, `ESERVFAIL` and `ECONNREFUSED`.
 *
 * ```ts
 * import dns from "node:dns/promises";
 * import { resolver } from "cerojs/net/dns/node";
 *
 * resolver(dns); // or a `new dns.Resolver()` with its own servers and timeout
 * ```
 */
export function resolver(dns: NodeDns): Resolver {
  return {
    resolve: <T extends RecordType>(name: DomainName, type: T) =>
      Result.try(
        async () => {
          const answer = await dns.resolve(name, type);
          // A SOA answer is one object, not an array.
          return (Array.isArray(answer) ? answer : [answer]).map((value) =>
            read(type, value),
          ) as RecordOf<T>[];
        },
        (cause) => {
          const { code, message } = (cause ?? {}) as { code?: string; message?: string };
          if (code !== undefined && NOT_FOUND.has(code)) return notFound(name, type);
          return failed(
            name,
            type,
            message ?? String(cause),
            code !== undefined && TEMPORARY.has(code),
            cause,
          );
        },
      ).flatMap((records) =>
        records.length ? Result.ok(records) : Result.error(notFound(name, type)),
      ),
  };
}

const nameOf = (value: string): string => value.replace(/\.$/, "").toLowerCase() || ".";

/** `node:dns` gives each byte of a text as one character, so decode the bytes as UTF-8. */
function textOf(value: string): string {
  try {
    return new TextDecoder("utf-8", { fatal: true }).decode(
      Uint8Array.from(value, (char) => {
        const code = char.charCodeAt(0);
        if (code > 255) throw new RangeError("already decoded");
        return code;
      }),
    );
  } catch {
    return value;
  }
}

function read(type: RecordType, value: any): DnsRecord {
  switch (type) {
    case "A":
    case "AAAA":
      return { type, address: parse(value).getOrThrow() };
    case "CNAME":
    case "NS":
    case "PTR":
      return { type, name: nameOf(value) };
    case "MX":
      return { type, priority: value.priority, exchange: nameOf(value.exchange) };
    case "SRV":
      return {
        type,
        priority: value.priority,
        weight: value.weight,
        port: value.port,
        target: nameOf(value.name),
      };
    case "SOA": {
      const { serial, refresh, retry, expire } = value;
      return {
        type,
        primary: nameOf(value.nsname),
        admin: nameOf(value.hostmaster),
        serial,
        refresh,
        retry,
        expire,
        minimumTtl: value.minttl,
      };
    }
    case "TXT":
      return { type, chunks: value.map(textOf) };
    case "CAA": {
      // The tag is a key: { critical: 0, issue: "pki.goog" }
      const tag = Object.keys(value).find((key) => key !== "critical" && key !== "type")!;
      return { type, critical: value.critical !== 0, tag, value: textOf(value[tag]) };
    }
  }
}
