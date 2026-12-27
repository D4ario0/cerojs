/**
 * IPv4 and IPv6 addresses and networks.
 *
 * `2001:DB8::1` and `2001:db8:0:0::1` are the same address, so comparing the text misses it. And a limit for
 * each address does not stop someone on IPv6, who usually has a whole /64 of them: `network` gives you what to
 * count by.
 *
 * Both are plain objects, so they pass through RPC and storage. Reading is strict: four decimal parts without
 * leading zeros, or IPv6 without a zone (`%eth0`).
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

/** Read an address from a copy of its 4 or 16 bytes. */
export function fromBytes(bytes: Uint8Array): Result<Address, IpError> {
  return bytes.length === 4 || bytes.length === 16
    ? Result.ok(addressOf(new Uint8Array(bytes)))
    : IpError.fail({ message: `An IP address has 4 or 16 bytes, not ${bytes.length}` });
}

/** Write an address in its one canonical form, which for IPv6 is that of RFC 5952. */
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

/** Whether both are the same address. `::ffff:10.0.0.1` and `10.0.0.1` are not. */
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
 * The network of an address: the bits after `prefix` are cleared. An IPv6 client usually has a whole /64,
 * so limit by network instead of by address:
 *
 * ```ts
 * const key = Ip.network(ip, ip.version === 6 ? 64 : 32).map(Ip.formatNetwork);
 * ```
 *
 * A prefix over 32 for IPv4, or 128 for IPv6, is a `CidrError`.
 */
export const network = (address: Address, prefix: number): Result<Network, CidrError> =>
  withPrefix(address, prefix).map(clear);

/** Clear the bits after the prefix, which was checked. */
const clear = ({ address, prefix }: Network): Network => ({
  address: addressOf(address.bytes.map((byte, i) => byte & maskByte(prefix, i))),
  prefix,
});

/**
 * Read a network, such as `10.0.0.0/8`. `10.0.0.1/8` is an error, since it is more likely a typo than a
 * range. `IpInterface` reads those.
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

/** Write a network, such as `10.0.0.0/8`. */
export const formatNetwork = ({ address, prefix }: Network): string =>
  `${format(address)}/${prefix}`;

/** Read a network from its address followed by its netmask, 8 or 32 bytes, as X.509 name constraints have it. */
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

/** Write a network as its address followed by its netmask: 8 bytes for IPv4 and 32 for IPv6. */
export function toMaskBytes({ address: { bytes }, prefix }: Network): Uint8Array<ArrayBuffer> {
  return Uint8Array.from([...bytes, ...Array.from(bytes, (_, i) => maskByte(prefix, i))]);
}

/** Whether an address is in a network. One of the other version never is, not even `::ffff:10.0.0.1` in `10.0.0.0/8`. */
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
 * Whether an address is one of the internet. It is `false` for private, loopback, link-local, multicast,
 * documentation and other reserved ranges. An IPv4 address inside an IPv6 one (`::ffff:10.0.0.1`) is
 * judged by itself.
 *
 * In doubt it says `false`: a few anycast services inside reserved ranges, such as `192.0.0.9`, and 6to4.
 */
export function isPublic({ bytes }: Address): boolean {
  const isIn = ([prefix, ...start]: Range) => samePrefix(start, bytes, prefix);
  if (bytes.length === 4) return !NOT_PUBLIC_V4.some(isIn);
  if (isIn(MAPPED) || isIn(NAT64)) return isPublic(addressOf(bytes.slice(12)));
  return isIn([3, 0x20]) && !NOT_PUBLIC_V6.some(isIn);
}
