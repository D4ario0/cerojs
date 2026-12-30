/**
 * IP addresses and networks, host names, DNS, and a check for URLs that a user asks your server to call.
 *
 * Addresses, hosts and URLs look like plain text, and code that treats them as plain text fails:
 *
 * - One IPv6 address has many spellings.
 * - `split(":")` breaks on `[::1]:443`.
 * - A URL from a customer can point inside your own network.
 *
 * Functions that parse text return a `Result` with a tagged error, such as `IpError`. Functions that build a
 * value from invalid input, such as port 70000, also return a `Result`.
 * @module
 */

export * as AddressResolver from "./address-resolver.ts";
export * as Dns from "./dns/index.ts";
export * as Host from "./host.ts";
export * as Ip from "./ip.ts";
export * as IpInterface from "./ip-interface.ts";
export * as Url from "./url.ts";
