/**
 * IPv4 and IPv6 addresses and networks.
 *
 * `2001:DB8::1` and `2001:db8:0:0::1` are the same address, so a text comparison fails. Also, a rate limit per
 * address does not stop an IPv6 user, who usually has a whole /64 of addresses. Use `network` to get the range to
 * count by.
 *
 * `Address` and `Network` are plain objects, so they pass through structured clone in RPC and storage. Parsing
 * is strict: IPv4 needs four decimal parts without leading zeros, and IPv6 cannot have a zone (`%eth0`).
 *
 * @example
 * ```ts
 * import { Ip } from "cerojs/net";
 *
 * const ip = Ip.parse("2001:DB8:0:0::1").getOrThrow();
 * Ip.format(ip); // "2001:db8::1"
 * Ip.network(ip, 64).map(Ip.formatNetwork); // Ok("2001:db8::/64")
 * Ip.isPublic(ip); // false: a range for documentation
 * ```
 * @module
 */

import { Result } from "../result.ts";
import {
  addressOf,
  badCidr,
  IpError,
  parseCidr,
  withPrefix,
  type Address,
  type CidrError,
  type Network,
} from "./address.ts";

export { CidrError, IpError, parse, type Address, type Network } from "./address.ts";

/** Make an address from a copy of 4 or 16 bytes. Another length is an `IpError`. */
export function fromBytes(bytes: Uint8Array): Result<Address, IpError> {
  return bytes.length === 4 || bytes.length === 16
    ? Result.ok(addressOf(new Uint8Array(bytes)))
    : IpError.fail({ message: `An IP address has 4 or 16 bytes, not ${bytes.length}` });
}

/**
 * Format an address. IPv6 uses the lowercase, shortened form of RFC 5952. The function writes an IPv4-mapped
 * address in hex, such as `::ffff:a00:1`.
 */
export function format({ bytes }: Address): string {
  if (bytes.length === 4) return bytes.join(".");
  const groups = Array.from({ length: 8 }, (_, i) => (bytes[2 * i]! << 8) | bytes[2 * i + 1]!);
  let start = -1;
  let length = 1; // a single zero group is not shortened
  for (let i = 0; i < 8; i++) {
    let end = i;
    while (end < 8 && groups[end] === 0) end++;
    if (end - i > length) [start, length] = [i, end - i];
    i = end;
  }
  const hex = groups.map((group) => group.toString(16));
  return start < 0
    ? hex.join(":")
    : `${hex.slice(0, start).join(":")}::${hex.slice(start + length).join(":")}`;
}

/** Whether `a` and `b` are the same address. `::ffff:10.0.0.1` and `10.0.0.1` are not equal. */
export const equals = (a: Address, b: Address): boolean =>
  a.bytes.length === b.bytes.length && samePrefix(a.bytes, b.bytes, a.bytes.length * 8);

/** Compare the first bits. Bytes missing in `a` count as zero. */
function samePrefix(a: ArrayLike<number>, b: Uint8Array, prefix: number): boolean {
  for (let i = 0; i * 8 < prefix; i++) {
    const mask = maskByte(prefix, i);
    if (((a[i] ?? 0) & mask) !== (b[i]! & mask)) return false;
  }
  return true;
}

/** Byte `i` of the netmask. */
const maskByte = (prefix: number, i: number): number =>
  (0xff00 >> Math.max(0, Math.min(8, prefix - i * 8))) & 0xff;

/**
 * The network of an address, with the bits after `prefix` set to zero. An IPv6 client usually has a whole /64,
 * so rate limit IPv6 by network:
 *
 * ```ts
 * const key = Ip.network(ip, ip.version === 6 ? 64 : 32).map(Ip.formatNetwork);
 * ```
 *
 * A prefix outside 0 to 32 for IPv4, or 0 to 128 for IPv6, is a `CidrError`.
 */
export const network = (address: Address, prefix: number): Result<Network, CidrError> =>
  withPrefix(address, prefix).map(clear);

/** Clear the bits after the prefix. The caller checked the prefix. */
const clear = ({ address, prefix }: Network): Network => ({
  address: addressOf(address.bytes.map((byte, i) => byte & maskByte(prefix, i))),
  prefix,
});

/**
 * Parse a network, such as `10.0.0.0/8`. `10.0.0.1/8` is an error, because it is more likely a typo than a
 * range. Parse an address with its prefix with `IpInterface.parse`. Invalid text is a `CidrError`.
 */
export function parseNetwork(text: string): Result<Network, CidrError> {
  return parseCidr(text).flatMap(withoutHostBits);
}

function withoutHostBits(value: Network): Result<Network, CidrError> {
  const range = clear(value);
  return equals(range.address, value.address)
    ? Result.ok(value)
    : badCidr(
        `${format(value.address)}/${value.prefix} has bits set after its prefix. The network is ${formatNetwork(range)}`,
      );
}

/** Format a network, such as `10.0.0.0/8`. */
export const formatNetwork = ({ address, prefix }: Network): string =>
  `${format(address)}/${prefix}`;

/**
 * Make a network from the address bytes followed by the netmask bytes, 8 or 32 bytes in total, as in X.509 name
 * constraints. A wrong length, a mask with a gap, or address bits set after the mask give a `CidrError`.
 */
export function fromMaskBytes(bytes: Uint8Array): Result<Network, CidrError> {
  if (bytes.length !== 8 && bytes.length !== 32)
    return badCidr(`An address and its netmask have 8 or 32 bytes, not ${bytes.length}`);
  const size = bytes.length / 2;
  const mask = bytes.subarray(size);
  let prefix = 0;
  while (prefix < size * 8 && mask[prefix >> 3]! & (0x80 >> (prefix & 7))) prefix++;
  if (mask.some((byte, i) => byte !== maskByte(prefix, i)))
    return badCidr("The netmask has ones after a zero");
  return withoutHostBits({ address: addressOf(bytes.slice(0, size)), prefix });
}

/** Convert a network to its address bytes followed by its netmask bytes: 8 bytes for IPv4 and 32 for IPv6. */
export function toMaskBytes({ address: { bytes }, prefix }: Network): Uint8Array<ArrayBuffer> {
  return Uint8Array.from([...bytes, ...Array.from(bytes, (_, i) => maskByte(prefix, i))]);
}

/** Whether `address` is in the network. An address of the other IP version never is, so `10.0.0.0/8` does not contain `::ffff:10.0.0.1`. */
export const contains = ({ address: { bytes }, prefix }: Network, address: Address): boolean =>
  bytes.length === address.bytes.length && samePrefix(bytes, address.bytes, prefix);

type Range = readonly [prefix: number, ...start: number[]];

// From the IANA special-purpose address registries, plus multicast.
const NOT_PUBLIC_V4: readonly Range[] = [
  [8, 0],
  [8, 10],
  [10, 100, 64],
  [8, 127],
  [16, 169, 254],
  [12, 172, 16],
  [24, 192, 0, 0],
  [24, 192, 0, 2],
  [24, 192, 88, 99],
  [16, 192, 168],
  [15, 198, 18],
  [24, 198, 51, 100],
  [24, 203, 0, 113],
  [3, 224],
];
// Within 2000::/3, the only part of IPv6 given out for the internet.
const NOT_PUBLIC_V6: readonly Range[] = [
  [23, 0x20, 0x01],
  [32, 0x20, 0x01, 0x0d, 0xb8],
  [16, 0x20, 0x02],
  [20, 0x3f, 0xff],
];
// IPv4 inside IPv6: ::ffff:0:0/96 and 64:ff9b::/96.
const MAPPED: Range = [96, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0xff, 0xff];
const NAT64: Range = [96, 0, 0x64, 0xff, 0x9b];

/**
 * Whether an address is a public internet address. It is `false` for private, loopback, link-local, multicast,
 * documentation and other reserved ranges. For `::ffff:0:0/96` and `64:ff9b::/96`, the function judges the IPv4
 * address inside.
 *
 * In doubt, the result is `false`. This covers 6to4 addresses and some anycast services in reserved ranges, such
 * as `192.0.0.9`.
 *
 * Check each resolved address of a name before your server connects. `Url.parsePublic` checks only the text.
 *
 * ```ts
 * const found = await AddressResolver.resolve(dns, "example.com:443");
 * const safe = found.map(all => all.every(({ address }) => Ip.isPublic(address)));
 * ```
 */
export function isPublic({ bytes }: Address): boolean {
  const isIn = ([prefix, ...start]: Range) => samePrefix(start, bytes, prefix);
  if (bytes.length === 4) return !NOT_PUBLIC_V4.some(isIn);
  if (isIn(MAPPED) || isIn(NAT64)) return isPublic(addressOf(bytes.slice(12)));
  return isIn([3, 0x20]) && !NOT_PUBLIC_V6.some(isIn);
}
