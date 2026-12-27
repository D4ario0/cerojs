/**
 * From `host:port` to addresses to connect to.
 *
 * People write names, and a socket needs addresses. An IP address stays as it is, and a name is looked up.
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
 * Get at least one address, without repeating any. Those of `fe80::/10` that DNS gives are left out: they
 * only work together with a network card, which DNS does not name.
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
