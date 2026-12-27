import { malformed, Malformed, read } from "../encoding/der.ts";
import * as Pem from "../encoding/pem.ts";
import type { NativeOptions } from "../../_internal/node-crypto.ts";
import { Result } from "../../result.ts";
import { TaggedError } from "../../tagged-error.ts";
import { known } from "./extensions.ts";
import { fromDer } from "./fields.ts";
import { distinguishedName } from "./names.ts";
import { fromNode, nativeX509, type NativeX509 } from "./native.ts";
import { publicKey } from "./public-key.ts";
import type { Certificate } from "./types.ts";

/** Not a certificate, or one that breaks the rules of DER or of RFC 5280. */
export class InvalidCertificate
  extends /* @__PURE__ */ TaggedError("InvalidCertificate")<{
    message: string;
    cause?: unknown;
  }> {}

function fromPem(text: string): Uint8Array {
  const block = Pem.decode(text, ["CERTIFICATE"]);
  return block.ok ? block.value.der : malformed(block.error);
}

function build(bytes: Uint8Array, native: NativeX509 | undefined): Certificate {
  const root = read(bytes);
  const checked = fromDer(root);
  const { spki, serialNumber, ...fields } =
    (native && fromNode(native, checked, root.raw)) ?? checked;
  if (fields.notAfter < fields.notBefore) malformed("It ends before it starts");
  const issuer = distinguishedName(read(fields.issuerDer));
  if (!issuer) malformed("The issuer has no name");
  const { algorithm, key } = publicKey(read(spki));
  const extensions = known(fields.extensions);
  const { keyUsage } = extensions;
  return {
    ...fields,
    version: fields.version as Certificate["version"],
    serialNumber: serialNumber.toString(),
    issuer,
    subject: distinguishedName(read(fields.subjectDer)),
    der: root.raw,
    publicKeyAlgorithm: algorithm,
    spki,
    ...(key && { publicKey: key }),
    ...extensions,
    canSign:
      !keyUsage || keyUsage.includes("digitalSignature") || keyUsage.includes("nonRepudiation"),
  };
}

/** `parse` with a chosen `X509Certificate`, or without one. */
export function parseWith(
  native: NativeX509 | undefined,
  input: Uint8Array | string,
): Result<Certificate, InvalidCertificate> {
  const result = Result.try(() =>
    build(typeof input === "string" ? fromPem(input) : input, native),
  );
  if (result.ok) return Result.ok(result.value);
  const cause: unknown = result.error;
  return InvalidCertificate.fail({
    message: cause instanceof Malformed ? cause.message : "Could not read the certificate",
    cause,
  });
}

/**
 * Read a certificate, in DER or in PEM with one `CERTIFICATE`. It does not check who signed it, its dates
 * or whether to trust it.
 *
 * @param options.native - `true` reads the fields with Node's `X509Certificate` where that has them all, since
 *   26.14. The result is the same. Ours was faster when we measured it, so it is the default.
 */
export const parse = (
  input: Uint8Array | string,
  { native = false }: NativeOptions = {},
): Result<Certificate, InvalidCertificate> => parseWith(native ? nativeX509() : undefined, input);
