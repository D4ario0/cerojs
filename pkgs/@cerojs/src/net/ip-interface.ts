/**
 * An address together with the size of its network, as a network card has it: `192.0.2.5/24`. An
 * `Ip.Network` is the range alone, `192.0.2.0/24`.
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

/** An address and the prefix of its network. */
export interface IpInterface {
  readonly address: Ip.Address;
  readonly prefix: number;
}

/** Put an address and a prefix together. One over 32 for IPv4, or 128 for IPv6, is a `CidrError`. */
export const make = (address: Ip.Address, prefix: number): Result<IpInterface, Ip.CidrError> =>
  withPrefix(address, prefix);

/** Read an address and prefix, such as `192.0.2.5/24`. */
export const parse = (text: string): Result<IpInterface, Ip.CidrError> => parseCidr(text);

/** Write the address and prefix, such as `192.0.2.5/24`. */
export const format = ({ address, prefix }: IpInterface): string =>
  `${Ip.format(address)}/${prefix}`;

/** The network it belongs to. */
export const network = ({ address, prefix }: IpInterface): Result<Ip.Network, Ip.CidrError> =>
  Ip.network(address, prefix);
