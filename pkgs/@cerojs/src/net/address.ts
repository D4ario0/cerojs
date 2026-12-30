/** What `Ip` and `IpInterface` share. */
import { Result } from "../result.ts";
import { TaggedError } from "../tagged-error.ts";
import { quote } from "./quote.ts";

/** An IPv4 or IPv6 address, as 4 or 16 bytes in network order. */
export interface Address {
  readonly version: 4 | 6;
  readonly bytes: Uint8Array;
}

/** A range: every address with the same first `prefix` bits. The later bits of `address` are zero. */
export interface Network {
  readonly address: Address;
  readonly prefix: number;
}

/** The text or the bytes are not an IP address. */
export class IpError extends /* @__PURE__ */ TaggedError("IpError")<{ message: string }> {}

/**
 * An invalid address with a prefix or netmask. Causes: bad text, a prefix out of range, a netmask with a
 * gap, a wrong byte length, and a network with bits set after its prefix.
 */
export class CidrError extends /* @__PURE__ */ TaggedError("CidrError")<{ message: string }> {}

export const badCidr = (message: string) => CidrError.fail({ message });

function ipv4(text: string): number[] | undefined {
  const parts = text.split(".");
  if (
    parts.length !== 4 ||
    parts.some((part) => !/^(0|[1-9]\d{0,2})$/.test(part) || Number(part) > 255)
  )
    return undefined;
  return parts.map(Number);
}

function ipv6(text: string): number[] | undefined {
  const halves = text.split("::");
  if (halves.length > 2) return undefined;
  const [left = [], right = []] = halves.map((half) => (half ? half.split(":") : []));
  const last = halves.length === 2 ? right : left;
  let tail: number[] = [];
  if (last.at(-1)?.includes(".")) {
    const v4 = ipv4(last.pop()!);
    if (!v4) return undefined;
    tail = v4;
  }
  const count = left.length + right.length + tail.length / 2;
  // "::" stands for at least one group.
  if (halves.length === 1 ? count !== 8 : count > 7) return undefined;
  const groups = [...left, ...Array<string>(8 - count).fill("0"), ...right];
  if (groups.some((group) => !/^[0-9a-f]{1,4}$/i.test(group))) return undefined;
  return [
    ...groups.flatMap((group) => [parseInt(group, 16) >> 8, parseInt(group, 16) & 255]),
    ...tail,
  ];
}

export const addressOf = (bytes: Uint8Array): Address => ({
  version: bytes.length === 4 ? 4 : 6,
  bytes,
});

/**
 * Parse an address, such as `192.0.2.1`, `2001:db8::1` or `::ffff:192.0.2.1`. Other text is an `IpError`, including
 * brackets, a port, a zone such as `%eth0`, or a leading zero in IPv4.
 */
export function parse(text: string): Result<Address, IpError> {
  const bytes = text.length > 45 ? undefined : text.includes(":") ? ipv6(text) : ipv4(text);
  return bytes
    ? Result.ok(addressOf(Uint8Array.from(bytes)))
    : IpError.fail({ message: `Not an IP address: ${quote(text)}` });
}

/** Combine an address and a prefix, if the prefix is in range for the IP version. */
export const withPrefix = (address: Address, prefix: number): Result<Network, CidrError> =>
  inRange(address, prefix)
    ? Result.ok({ address, prefix })
    : badCidr(
        `The prefix of an IPv${address.version} address goes from 0 to ${address.bytes.length * 8}, got ${prefix}`,
      );

const inRange = ({ bytes }: Address, prefix: number) =>
  Number.isInteger(prefix) && prefix >= 0 && prefix <= bytes.length * 8;

/** Parse an address and a prefix. The address can have bits set after the prefix. */
export function parseCidr(text: string): Result<Network, CidrError> {
  const [, before = "", after = ""] = /^([^/]*)\/(0|[1-9]\d{0,2})$/.exec(text) ?? [];
  const address = parse(before);
  const prefix = Number(after);
  if (!address.ok || !inRange(address.value, prefix))
    return badCidr(`Not an IP address and prefix: ${quote(text)}`);
  return Result.ok({ address: address.value, prefix });
}
