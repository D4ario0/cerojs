/**
 * Read what a certificate says, and check that another certificate issued it.
 * @module
 */

export { parse } from "./parse.ts";
export { verify, type VerifyOptions } from "./verify.ts";
export type {
  Certificate,
  DistributionPoint,
  Extension,
  GeneralName,
  HashName,
  KeyUsage,
  PssParameters,
  PublicKey,
  RevocationReason,
} from "./types.ts";

/** Object identifiers (OIDs) to look for in `extendedKeyUsage`. */
export const Purpose = {
  serverAuth: "1.3.6.1.5.5.7.3.1",
  clientAuth: "1.3.6.1.5.5.7.3.2",
  codeSigning: "1.3.6.1.5.5.7.3.3",
  emailProtection: "1.3.6.1.5.5.7.3.4",
  timeStamping: "1.3.6.1.5.5.7.3.8",
  ocspSigning: "1.3.6.1.5.5.7.3.9",
  any: "2.5.29.37.0",
} as const;
