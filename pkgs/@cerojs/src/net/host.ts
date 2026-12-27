/**
 * Host names, and hosts with a port. A host is an IP address or a domain name.
 *
 * `split(":")` is how `host:port` is usually read, until the host is `[2001:db8::1]:443`. These also check
 * what they read: a name that DNS allows, and a port that exists.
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

/** A domain name in lowercase that {@link parseDomain} checked. It ends in a dot only if the text did. */
export type DomainName = string & { readonly [domain]: true };

/** An IP address or a domain name. `kind` says which. */
export type Host =
  | { readonly kind: "ip"; readonly address: Ip.Address }
  | { readonly kind: "domain"; readonly name: DomainName };

/** A host and the port to use. */
export interface HostPort {
  readonly host: Host;
  /** From 0 to 65535. */
  readonly port: number;
}

/** The text is not an IP address or a domain name, or has no port where one is needed. */
export class HostError extends /* @__PURE__ */ TaggedError("HostError")<{ message: string }> {}

/** The port is not a whole number from 0 to 65535. */
export class PortError extends /* @__PURE__ */ TaggedError("PortError")<{ message: string }> {}

const badHost = (message: string) => HostError.fail({ message });

/**
 * Read a domain name: up to 253 characters, in labels of up to 63 letters, digits, `-` and `_`, the last
 * for names such as `_dmarc.example.com`. Convert names in other alphabets first: `new URL` does.
 *
 * A name that ends in a number, also as `0x7f`, is an error, because URLs read it as an IPv4 address.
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

/** The name with a dot at the end, which says that it is complete. */
export const toFullyQualified = (name: DomainName): DomainName =>
  (name.endsWith(".") ? name : `${name}.`) as DomainName;

/** The name without a dot at the end. */
export const toRelative = (name: DomainName): DomainName => name.replace(/\.$/, "") as DomainName;

/** Read an IP address, an IPv6 address in brackets, or a domain name. */
export function parse(text: string): Result<Host, HostError> {
  const inside = /^\[(.*:.*)\]$/.exec(text)?.[1];
  const address = Ip.parse(inside ?? text);
  if (address.ok) return Result.ok({ kind: "ip", address: address.value });
  return parseDomain(text).match({
    Ok: (name): Result<Host, HostError> => Result.ok({ kind: "domain", name }),
    HostError: () => badHost(`Not an IP address or a domain name: ${quote(text)}`),
  });
}

/** Write a host, without brackets. */
export const format = (host: Host): string =>
  host.kind === "ip" ? Ip.format(host.address) : host.name;

/** Read a port, without a sign or leading zeros. */
export function parsePort(text: string): Result<number, PortError> {
  return /^(0|[1-9]\d{0,4})$/.test(text) && Number(text) <= 65535
    ? Result.ok(Number(text))
    : PortError.fail({ message: `Not a port from 0 to 65535: ${quote(text)}` });
}

/** Put a host and a port together. */
export const withPort = (host: Host, port: number): Result<HostPort, PortError> =>
  Number.isInteger(port) && port >= 0 && port <= 65535
    ? Result.ok({ host, port })
    : PortError.fail({ message: `A port goes from 0 to 65535, got ${port}` });

/** Read `host:port`. IPv6 needs brackets, as in `[::1]:80`. */
export function parseHostPort(text: string): Result<HostPort, HostError | PortError> {
  const [, before, after] = /^(\[[^\]]*\]|[^:]*):([^:]*)$/.exec(text) ?? [];
  if (before === undefined || after === undefined)
    return badHost(`Not a host and port, with IPv6 in brackets: ${quote(text)}`);
  const host = parse(before);
  return host.ok ? parsePort(after).map((port) => ({ host: host.value, port })) : host;
}

/** Write `host:port`, with IPv6 in brackets. */
export const formatHostPort = ({ host, port }: HostPort): string =>
  host.kind === "ip" && host.address.version === 6
    ? `[${format(host)}]:${port}`
    : `${format(host)}:${port}`;
