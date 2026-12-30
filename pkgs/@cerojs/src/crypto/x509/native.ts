import { nodeCrypto } from "../../_internal/node-crypto.ts";
import { Result } from "../../result.ts";
import type { Fields } from "./fields.ts";

/** The part of `X509Certificate` that cerojs uses. Node has all of it since 26.14. */
interface NativeCertificate {
  readonly version: number;
  readonly serialNumber: string;
  readonly issuerName: { readonly raw: Uint8Array };
  readonly subjectName: { readonly raw: Uint8Array };
  readonly validFromDate: Date;
  readonly validToDate: Date;
  readonly signature: {
    readonly algorithm: { readonly oid: string; readonly parameters?: Uint8Array };
    readonly value: Uint8Array;
  };
  readonly tbs: Uint8Array;
  readonly extensions: readonly {
    readonly oid: string;
    readonly critical: boolean;
    readonly value: Uint8Array;
  }[];
}
export type NativeX509 = new (der: Uint8Array) => NativeCertificate;

/**
 * The `X509Certificate` of Node, or `undefined` where it is missing or has no `extensions` or `tbs`: browsers,
 * Workers and Node before 26.14.
 */
export function nativeX509(): NativeX509 | undefined {
  const native = nodeCrypto<{ X509Certificate: NativeX509 }>()?.X509Certificate;
  return native && "extensions" in native.prototype && "tbs" in native.prototype
    ? native
    : undefined;
}

// Without the Buffer class, so both ways give the same type.
const plain = (bytes: Uint8Array): Uint8Array =>
  new Uint8Array(bytes.buffer, bytes.byteOffset, bytes.byteLength);

/**
 * The fields as Node reads them, or `undefined` if Node rejects the certificate. OpenSSL accepts impossible
 * dates, mismatched signature algorithms and more. So `checked` comes from the cerojs reader, whose rules apply
 * on every platform. test/x509.test.ts compares both on broken certificates.
 */
export function fromNode(
  X509Certificate: NativeX509,
  checked: Fields,
  der: Uint8Array,
): Fields | undefined {
  const result = Result.try((): Fields => {
    const cert = new X509Certificate(der);
    const { algorithm, value } = cert.signature;
    return {
      version: cert.version,
      serialNumber: BigInt(`0x${cert.serialNumber}`),
      issuerDer: plain(cert.issuerName.raw),
      subjectDer: plain(cert.subjectName.raw),
      notBefore: cert.validFromDate.getTime() / 1000,
      notAfter: cert.validToDate.getTime() / 1000,
      signatureAlgorithm: algorithm.oid,
      ...(algorithm.parameters && { signatureParameters: plain(algorithm.parameters) }),
      signature: plain(value),
      tbs: plain(cert.tbs),
      spki: checked.spki,
      extensions: cert.extensions.map(({ oid, critical, value }) => ({
        oid,
        critical,
        value: plain(value),
      })),
    };
  });
  return result.ok ? result.value : undefined;
}
