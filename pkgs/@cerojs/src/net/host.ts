/**
 * Host names, and hosts with a port. A host is an IP address or a domain name.
 *
 * Code often parses `host:port` with `split(":")`, which fails on `[2001:db8::1]:443`. The `Host` parsers handle
 * IPv6, and check that DNS allows the name and that the port is from 0 to 65535.
 *
 * @example
 * ```ts
 * import { Host } from "cerojs/net";
 *
 * Host.parseHostPort("Example.COM:8080").map(Host.formatHostPort); // Ok("example.com:8080")
 * Host.parseHostPort("[2001:db8::1]:443"); // Ok({ host: { kind: "ip", ... }, port: 443 })
 * Host.parseHostPort("example.com:99999"); // PortError
 * ```
 * @module
 */

import { Result } from "../result.ts";
import { TaggedError } from "../tagged-error.ts";
import * as Ip from "./ip.ts";
import { quote } from "./quote.ts";

declare const domain: unique symbol;

/** A lowercase domain name that {@link parseDomain} validated. `parseDomain` keeps a final dot only if the text has one. */
export type DomainName = string & { readonly [domain]: true };

/** An IP address or a domain name. `kind` is `"ip"` or `"domain"`. */
export type Host =
  | { readonly kind: "ip"; readonly address: Ip.Address }
  | { readonly kind: "domain"; readonly name: DomainName };

/** A host and the port to use. */
export interface HostPort {
  readonly host: Host;
  /** From 0 to 65535. */
  readonly port: number;
}

/** The host is invalid: bad text, a missing port where one is required, or an IP address of the wrong version. */
export class HostError extends /* @__PURE__ */ TaggedError("HostError")<{ message: string }> {}

/** The port is not a whole number from 0 to 65535. */
export class PortError extends /* @__PURE__ */ TaggedError("PortError")<{ message: string }> {}

const badHost = (message: string) => HostError.fail({ message });

/**
 * Parse a domain name of up to 253 characters, without the final dot. Each label has up to 63 letters, digits,
 * `-` and `_`, and cannot start or end with `-`. The `_` allows names such as `_dmarc.example.com`.
 *
 * Convert a name in a non-Latin alphabet first, for example with `new URL`.
 *
 * A name whose last label is a number, such as `7` or `0x7f`, is a `HostError`, because URLs read it as IPv4.
 */
export function parseDomain(text: string): Result<DomainName, HostError> {
  const name = text.toLowerCase();
  const labels = name.replace(/\.$/, "").split(".");
  const valid =
    name.length <= (name.endsWith(".") ? 254 : 253) &&
    labels.every((label) => /^[a-z0-9_]([a-z0-9_-]{0,61}[a-z0-9_])?$/.test(label)) &&
    !/^(\d+|0x[0-9a-f]*)$/.test(labels.at(-1)!);
  return valid ? Result.ok(name as DomainName) : badHost(`Not a domain name: ${quote(text)}`);
}

/** The name with a final dot, which marks a fully qualified name. */
export const toFullyQualified = (name: DomainName): DomainName =>
  (name.endsWith(".") ? name : `${name}.`) as DomainName;

/** The name without the final dot. */
export const toRelative = (name: DomainName): DomainName => name.replace(/\.$/, "") as DomainName;

/** Parse an IP address, an IPv6 address in brackets, or a domain name. Other text is a `HostError`. */
export function parse(text: string): Result<Host, HostError> {
  const inside = /^\[(.*:.*)\]$/.exec(text)?.[1];
  const address = Ip.parse(inside ?? text);
  if (address.ok) return Result.ok({ kind: "ip", address: address.value });
  return parseDomain(text).match({
    Ok: (name): Result<Host, HostError> => Result.ok({ kind: "domain", name }),
    HostError: () => badHost(`Not an IP address or a domain name: ${quote(text)}`),
  });
}

/** Format a host. An IPv6 address has no brackets. */
export const format = (host: Host): string =>
  host.kind === "ip" ? Ip.format(host.address) : host.name;

/** Parse a port from 0 to 65535, without a sign or leading zeros. Other text is a `PortError`. */
export function parsePort(text: string): Result<number, PortError> {
  return /^(0|[1-9]\d{0,4})$/.test(text) && Number(text) <= 65535
    ? Result.ok(Number(text))
    : PortError.fail({ message: `Not a port from 0 to 65535: ${quote(text)}` });
}

/** Combine a host and a port. A port that is not a whole number from 0 to 65535 is a `PortError`. */
export const withPort = (host: Host, port: number): Result<HostPort, PortError> =>
  Number.isInteger(port) && port >= 0 && port <= 65535
    ? Result.ok({ host, port })
    : PortError.fail({ message: `A port goes from 0 to 65535, got ${port}` });

/**
 * Parse `host:port`. IPv6 needs brackets, as in `[::1]:80`. The port is required. A bad host or a missing port is
 * a `HostError`, and a bad port is a `PortError`.
 */
export function parseHostPort(text: string): Result<HostPort, HostError | PortError> {
  const [, before, after] = /^(\[[^\]]*\]|[^:]*):([^:]*)$/.exec(text) ?? [];
  if (before === undefined || after === undefined)
    return badHost(`Not a host and port, with IPv6 in brackets: ${quote(text)}`);
  const host = parse(before);
  return host.ok ? parsePort(after).map((port) => ({ host: host.value, port })) : host;
}

/** Format `host:port`, with brackets around IPv6. */
export const formatHostPort = ({ host, port }: HostPort): string =>
  host.kind === "ip" && host.address.version === 6
    ? `[${format(host)}]:${port}`
    : `${format(host)}:${port}`;
