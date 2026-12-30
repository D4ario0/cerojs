/**
 * Turn `host:port` into addresses that you can connect to.
 *
 * Users type domain names, but a socket needs IP addresses. `resolve` returns an IP address unchanged and looks
 * up a domain name with DNS.
 *
 * @example
 * ```ts
 * import { AddressResolver } from "cerojs/net";
 * import { resolver } from "cerojs/net/dns/doh";
 *
 * await AddressResolver.resolve(resolver(), "example.com:443", { family: 4 });
 * // Ok([{ address: { version: 4, bytes }, port: 443 }])
 * ```
 * @module
 */

import { uniqueBy } from "../utils/arr.ts";
import { Result, type AsyncResult } from "../result.ts";
import { notFound } from "./dns/errors.ts";
import {
  lookup,
  type DnsError,
  type DnsNotFound,
  type LookupOptions,
  type Resolver,
} from "./dns/index.ts";
import { HostError, parseHostPort, type HostPort, type PortError } from "./host.ts";
import { format, type Address } from "./ip.ts";

/** An address and a port, ready to connect to. */
export interface SocketAddress {
  readonly address: Address;
  readonly port: number;
}

/**
 * Get at least one address, without duplicates. It omits the link-local `fe80::/10` addresses from DNS, because
 * they need a network interface, which DNS does not give.
 *
 * A string `target` needs a port, such as `example.com:443`. An IP address needs no DNS query. It fails with:
 *
 * | Error | When |
 * | --- | --- |
 * | `HostError` | bad host, missing port, or an IP address of the wrong `family` |
 * | `PortError` | bad port |
 * | `DnsNotFound` | no usable address |
 * | `DnsError` | no usable DNS answer |
 *
 * ```ts
 * const found = await AddressResolver.resolve(dns, "example.com:443");
 * found.match({
 *   Ok: all => all.length,
 *   DnsError: e => (e.temporary ? "Try again" : e.message),
 *   Unknown: e => e.message,
 * });
 * ```
 */
export function resolve(
  dns: Resolver,
  target: string | HostPort,
  options: LookupOptions = {},
): AsyncResult<SocketAddress[], HostError | PortError | DnsNotFound | DnsError> {
  return Result.gen(async function* () {
    const { host, port } = typeof target === "string" ? yield* parseHostPort(target) : target;
    const { family } = options;
    if (host.kind === "ip") {
      if (family && host.address.version !== family) {
        return yield* HostError.make({
          message: `${format(host.address)} is not an IPv${family} address`,
        });
      }
      return [{ address: host.address, port }];
    }
    const found = yield* lookup(dns, host.name, options);
    const usable = uniqueBy(
      found.filter(({ bytes }) => !(bytes[0] === 0xfe && (bytes[1]! & 0xc0) === 0x80)),
      format,
    );
    if (!usable.length) return yield* notFound(host.name, "AAAA");
    return usable.map((address) => ({ address, port }));
  });
}
