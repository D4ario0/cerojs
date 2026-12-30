import { TaggedError } from "../../tagged-error.ts";
import type { RecordType } from "./index.ts";

/** The name does not exist, or has no records of this type. */
export class DnsNotFound
  extends /* @__PURE__ */ TaggedError("DnsNotFound")<{
    domain: string;
    type: RecordType;
    message: string;
  }> {}

/** The DNS query got no usable answer. */
export class DnsError
  extends /* @__PURE__ */ TaggedError("DnsError")<{
    domain: string;
    type: RecordType;
    /** Whether a new query can help, as after a timeout, no connection or a server failure. */
    temporary: boolean;
    cause: unknown;
    message: string;
  }> {}

export const notFound = (domain: string, type: RecordType) =>
  DnsNotFound.make({ domain, type, message: `${domain} has no ${type} records` });

export const failed = (
  domain: string,
  type: RecordType,
  why: string,
  temporary: boolean,
  cause: unknown,
) =>
  DnsError.make({
    domain,
    type,
    temporary,
    cause,
    message: `Could not get the ${type} records of ${domain}: ${why}`,
  });
