/**
 * Look up DNS records.
 *
 * Use it to check domain ownership, to find the mail servers of a domain, or to get the addresses of
 * a name before you connect. A `Resolver` sends the queries:
 *
 * - `cerojs/net/dns/doh`: DNS over HTTPS, which runs anywhere with `fetch`.
 * - `cerojs/net/dns/node`: uses `node:dns`.
 *
 * @example
 * ```ts
 * import { Dns, Host, Ip } from "cerojs/net";
 * import { resolver } from "cerojs/net/dns/doh";
 *
 * const dns = resolver();
 * const name = Host.parseDomain("example.com").getOrThrow();
 *
 * await dns.resolve(name, "MX"); // Ok([{ type: "MX", priority: 10, exchange: "mail.example.com" }])
 * (await Dns.lookup(dns, name)).map(found => found.map(Ip.format)); // Ok(["192.0.2.1", "2001:db8::1"])
 * ```
 * @module
 */

import { Result, type AsyncResult } from "../../result.ts";
import type { DomainName } from "../host.ts";
import type { Address } from "../ip.ts";
import { notFound, type DnsError, type DnsNotFound } from "./errors.ts";

export { DnsError, DnsNotFound } from "./errors.ts";

/**
 * A DNS record. Names in a record are lowercase, without a final dot. They are plain strings, because DNS allows
 * names that are not host names. `"."` is the root. An `MX` record with `exchange: "."` means the domain accepts no mail.
 */
export type DnsRecord =
  | { readonly type: "A"; readonly address: Address }
  | { readonly type: "AAAA"; readonly address: Address }
  | {
      readonly type: "CAA";
      readonly critical: boolean;
      readonly tag: string;
      readonly value: string;
    }
  | { readonly type: "CNAME"; readonly name: string }
  | { readonly type: "NS"; readonly name: string }
  | { readonly type: "PTR"; readonly name: string }
  | { readonly type: "MX"; readonly priority: number; readonly exchange: string }
  | {
      readonly type: "SOA";
      readonly primary: string;
      /** The email address of the zone administrator, with a dot instead of the `@`. */
      readonly admin: string;
      readonly serial: number;
      readonly refresh: number;
      readonly retry: number;
      readonly expire: number;
      readonly minimumTtl: number;
    }
  | {
      readonly type: "SRV";
      readonly priority: number;
      readonly weight: number;
      readonly port: number;
      readonly target: string;
    }
  /** `chunks.join("")` gives the whole text, which is how SPF and DKIM read it. */
  | { readonly type: "TXT"; readonly chunks: readonly string[] };

/** The record types that you can query. */
export type RecordType = DnsRecord["type"];

/** The record of one type, for example `RecordOf<"MX">`. */
export type RecordOf<T extends RecordType> = Extract<DnsRecord, { readonly type: T }>;

/**
 * An object that answers DNS queries. A success has at least one record.
 *
 * `DnsNotFound` means that the name does not exist, or has no record of that type. `DnsError` means that there was
 * no usable answer, and its `temporary` field says whether a new query can help.
 */
export interface Resolver {
  resolve<T extends RecordType>(
    name: DomainName,
    type: T,
  ): AsyncResult<RecordOf<T>[], DnsNotFound | DnsError>;
}

/** The options of `lookup`. */
export interface LookupOptions {
  /** Return only addresses of this IP version. Default: both. */
  readonly family?: 4 | 6;
}

/**
 * The addresses of a name, IPv4 first. If a query for either version fails with `DnsError`, `lookup` fails and
 * returns no partial list. A version without records is not a failure.
 *
 * With no address at all, the error is `DnsNotFound`. Its `type` is `"AAAA"` if `family` is 6, and `"A"` otherwise.
 */
export function lookup(
  dns: Resolver,
  name: DomainName,
  { family }: LookupOptions = {},
): AsyncResult<Address[], DnsNotFound | DnsError> {
  return Result.fromAsync(async () => {
    const types =
      family === 4
        ? (["A"] as const)
        : family === 6
          ? (["AAAA"] as const)
          : (["A", "AAAA"] as const);
    const answers = await Promise.all(types.map((type) => dns.resolve(name, type)));
    const found: Address[] = [];
    for (const answer of answers) {
      if (answer.ok) found.push(...answer.value.map((record) => record.address));
      else if (answer.error._tag === "DnsError") return Result.error(answer.error);
    }
    return found.length ? Result.ok(found) : Result.error(notFound(name, types[0]));
  });
}

/**
 * The names of an address, from its `PTR` records. The owner of the address writes these records, so they prove
 * nothing. An address without `PTR` records is a `DnsNotFound`.
 */
export const reverse = (
  dns: Resolver,
  address: Address,
): AsyncResult<string[], DnsNotFound | DnsError> =>
  dns.resolve(reverseName(address), "PTR").map((records) => records.map((record) => record.name));

/** The name that holds the `PTR` records of an address: `1.2.0.192.in-addr.arpa` for `192.0.2.1`. */
export function reverseName({ version, bytes }: Address): DomainName {
  const parts =
    version === 4
      ? [...bytes]
      : [...bytes].flatMap((byte) => [(byte >> 4).toString(16), (byte & 15).toString(16)]);
  return `${parts.reverse().join(".")}.${version === 4 ? "in-addr" : "ip6"}.arpa` as DomainName;
}
