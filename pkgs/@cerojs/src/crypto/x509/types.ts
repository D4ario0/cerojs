import type { usages, reasons } from "./extensions.ts";

/** What the key may be used for, as in the KeyUsage extension. */
export type KeyUsage = (typeof usages)[number];

/** Why a certificate was revoked, as a CRL says it. */
export type RevocationReason = (typeof reasons)[number];

/** A public key. Numbers are big-endian bytes without leading zeros. */
export type PublicKey =
  | { readonly type: "RSA"; readonly modulus: Uint8Array; readonly exponent: Uint8Array }
  | {
      readonly type: "RSA-PSS";
      readonly modulus: Uint8Array;
      readonly exponent: Uint8Array;
      /** Absent when the key does not limit how it signs. */
      readonly parameters?: PssParameters;
    }
  /** The point as written, compressed or not. It is not checked to be on the curve: importing the key does. */
  | { readonly type: "EC"; readonly curve: "P-256" | "P-384" | "P-521"; readonly point: Uint8Array }
  | { readonly type: "Ed25519" | "X25519"; readonly key: Uint8Array };

/** The hashes that a certificate can name. */
export type HashName = "SHA-1" | "SHA-256" | "SHA-384" | "SHA-512";

/** What an RSA-PSS key asks of its signatures. */
export interface PssParameters {
  readonly hash: HashName;
  readonly mgfHash: HashName;
  /** The shortest salt the key allows. */
  readonly saltLength: number;
}

/** A name in an extension, such as SubjectAltName. */
export type GeneralName =
  | { readonly type: "dns" | "email" | "uri"; readonly value: string }
  /** `"192.0.2.1"`, or a network such as `"10.0.0.0/8"` in name constraints. */
  | { readonly type: "ip"; readonly value: string }
  | { readonly type: "directory"; readonly value: string; readonly der: Uint8Array }
  | { readonly type: "registeredId"; readonly value: string }
  /** `value` is the DER of the name, for example of a Microsoft UPN. */
  | { readonly type: "other"; readonly oid: string; readonly value: Uint8Array }
  | { readonly type: "unsupported"; readonly der: Uint8Array };

/** An extension as it is in the certificate, known or not. */
export interface Extension {
  readonly oid: string;
  /** Whether you must reject the certificate if you do not understand this extension. */
  readonly critical: boolean;
  /** Its DER. */
  readonly value: Uint8Array;
}

/** Where to find the list of revoked certificates (CRL). */
export interface DistributionPoint {
  /** Where the CRL is, usually one URI. */
  readonly fullName?: readonly GeneralName[];
  readonly relativeName?: Uint8Array;
  /** Absent when the CRL covers every reason. */
  readonly reasons?: readonly RevocationReason[];
  readonly crlIssuer?: readonly GeneralName[];
}

/** The extensions that are read into fields. Each is absent when the certificate does not have it. */
export interface KnownExtensions {
  readonly keyUsage?: readonly KeyUsage[];
  /** OIDs, such as those in `X509.Purpose`. */
  readonly extendedKeyUsage?: readonly string[];
  readonly basicConstraints?: { readonly ca: boolean; readonly pathLength?: number };
  readonly subjectAltName?: readonly GeneralName[];
  readonly issuerAltName?: readonly GeneralName[];
  readonly subjectKeyId?: Uint8Array;
  readonly authorityKeyId?: {
    readonly keyId?: Uint8Array;
    readonly issuer?: readonly GeneralName[];
    readonly serialNumber?: string;
  };
  readonly crlDistributionPoints?: readonly DistributionPoint[];
  readonly authorityInfoAccess?: {
    readonly ocsp: readonly string[];
    readonly caIssuers: readonly string[];
  };
  readonly policies?: readonly { readonly oid: string; readonly cps: readonly string[] }[];
  readonly nameConstraints?: {
    readonly permitted: readonly GeneralName[];
    readonly excluded: readonly GeneralName[];
  };
  /** Statements of a European qualified certificate. `info` is DER. */
  readonly qcStatements?: readonly { readonly oid: string; readonly info?: Uint8Array }[];
}

/**
 * What a certificate says. Nothing in it was verified: anyone can write one with any name. Its bytes may
 * share the memory of what you passed to `parse`.
 */
export interface Certificate extends KnownExtensions {
  readonly version: 1 | 2 | 3;
  /** In decimal. It can be larger than a safe integer. */
  readonly serialNumber: string;
  /** Names as in RFC 2253, from the most specific part: `"CN=Ada,O=Example,C=EC"`. */
  readonly issuer: string;
  /** Empty when the certificate only has a `subjectAltName`. */
  readonly subject: string;
  /** The DER of the names, to compare them exactly. */
  readonly issuerDer: Uint8Array;
  readonly subjectDer: Uint8Array;
  /** The first and the last valid second, in Unix seconds. */
  readonly notBefore: number;
  readonly notAfter: number;
  readonly signatureAlgorithm: string;
  /** DER. */
  readonly signatureParameters?: Uint8Array;
  readonly signature: Uint8Array;
  /** The DER that was signed. */
  readonly tbs: Uint8Array;
  readonly der: Uint8Array;
  readonly publicKeyAlgorithm: string;
  /** The DER of the public key, for `KeyFormat.decode(cert.spki, "spki", ...)`. */
  readonly spki: Uint8Array;
  /** Absent for an algorithm that is not in `PublicKey`. */
  readonly publicKey?: PublicKey;
  /** All of them, in order. */
  readonly extensions: readonly Extension[];
  /** Critical extensions that were not read into a field. Reject the certificate unless you handle them. */
  readonly unhandledCritical: readonly string[];
  /** Whether KeyUsage allows signing documents. It says nothing about dates or trust. */
  readonly canSign: boolean;
}
