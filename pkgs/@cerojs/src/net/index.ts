/**
 * IP addresses and networks, host names, DNS, and a check for URLs that your server is asked to call.
 *
 * They all look like text, and handling them as text is how things go wrong: one IPv6 address has many
 * spellings, `split(":")` breaks on `[::1]:443`, and a URL that a customer gave you can point inside your own
 * network.
 *
 * Reading text returns a `Result` with the error of its module, such as `IpError`. So does building from values
 * that can make no sense, such as port 70000.
 * @module
 */

export * as AddressResolver from "./address-resolver.ts";
export * as Dns from "./dns/index.ts";
export * as Host from "./host.ts";
export * as Ip from "./ip.ts";
export * as IpInterface from "./ip-interface.ts";
export * as Url from "./url.ts";
