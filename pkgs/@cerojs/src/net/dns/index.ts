/**
 * Ask for DNS records.
 *
 * To check that a customer owns a domain, to see where its mail goes, or to know the address behind a name
 * before you connect. A `Resolver` does the asking, and there is one for each way: `cerojs/net/dns/doh` goes
 * over HTTPS and runs anywhere, and `cerojs/net/dns/node` uses `node:dns`.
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
 * A record. Names in it are lowercase, without a dot at the end. They are plain text, since DNS allows
 * names that are not host names. `"."` is the root: as the `exchange` of an `MX`, the domain takes no mail.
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
      /** The mail address of who runs it, with a dot instead of the `@`. */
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
  /** `chunks.join("")` is the whole text, as SPF and DKIM read it. */
  | { readonly type: "TXT"; readonly chunks: readonly string[] };

/** The types of record that can be asked for. */
export type RecordType = DnsRecord["type"];

/** The record of one type: `RecordOf<"MX">`. */
export type RecordOf<T extends RecordType> = Extract<DnsRecord, { readonly type: T }>;

/** Something that answers DNS queries. A success has at least one record. */
export interface Resolver {
  resolve<T extends RecordType>(
    name: DomainName,
    type: T,
  ): AsyncResult<RecordOf<T>[], DnsNotFound | DnsError>;
}

/** Which addresses to look for. */
export interface LookupOptions {
  /** Only addresses of this version. */
  readonly family?: 4 | 6;
}

/**
 * The addresses of a name, IPv4 first. If either version cannot be asked for, it fails, instead of giving
 * you half of them.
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

/** The names of an address, from its `PTR` records. Whoever has the address writes them, so they prove nothing. */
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
