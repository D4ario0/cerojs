/**
 * An IP address with the prefix length of its network, as a network interface has it: `192.0.2.5/24`.
 *
 * An `Ip.Network` is only the range, such as `192.0.2.0/24`.
 *
 * @example
 * ```ts
 * import { Ip, IpInterface } from "cerojs/net";
 *
 * const card = IpInterface.parse("192.0.2.5/24").getOrThrow();
 * Ip.format(card.address); // "192.0.2.5"
 * IpInterface.network(card).map(Ip.formatNetwork); // Ok("192.0.2.0/24")
 * ```
 * @module
 */

import type { Result } from "../result.ts";
import { parseCidr, withPrefix } from "./address.ts";
import * as Ip from "./ip.ts";

/** An address and the prefix length of its network. */
export interface IpInterface {
  readonly address: Ip.Address;
  readonly prefix: number;
}

/** Combine an address and a prefix length. A prefix outside 0 to 32 for IPv4, or 0 to 128 for IPv6, is a `CidrError`. */
export const make = (address: Ip.Address, prefix: number): Result<IpInterface, Ip.CidrError> =>
  withPrefix(address, prefix);

/** Parse an address with a prefix, such as `192.0.2.5/24`. Other text is a `CidrError`. */
export const parse = (text: string): Result<IpInterface, Ip.CidrError> => parseCidr(text);

/** Write the address and prefix, such as `192.0.2.5/24`. */
export const format = ({ address, prefix }: IpInterface): string =>
  `${Ip.format(address)}/${prefix}`;

/** The `Ip.Network` that contains the interface address. */
export const network = ({ address, prefix }: IpInterface): Result<Ip.Network, Ip.CidrError> =>
  Ip.network(address, prefix);
