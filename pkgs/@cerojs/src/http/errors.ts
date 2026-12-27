import type { StandardSchemaV1 } from "../schema.ts";
import { TaggedError } from "../tagged-error.ts";

/**
 * No answer, or one cut off while reading it: a bad URL, no connection, a failed TLS handshake. Also an option that
 * makes no sense, such as a `timeoutMs` of 0, and then nothing was sent.
 */
export class FetchError
  extends /* @__PURE__ */ TaggedError("FetchError")<{
    cause: unknown;
    message: string;
  }> {}

/** `timeoutMs` ran out, while waiting for the answer, between retries or reading the body. */
export class TimeoutError
  extends /* @__PURE__ */ TaggedError("TimeoutError")<{
    timeoutMs: number;
    message: string;
  }> {}

/** The `signal` you passed was aborted. Its reason is in `cause`. */
export class AbortError
  extends /* @__PURE__ */ TaggedError("AbortError")<{
    cause: unknown;
    message: string;
  }> {}

/** The server answered with a status other than 2xx. The body of `response` was not read. */
export class StatusError
  extends /* @__PURE__ */ TaggedError("StatusError")<{
    status: number;
    response: Response;
    message: string;
  }> {}

/** A value for a `{name}` in the path is missing, empty, `.` or `..`, or not valid text. Nothing was sent. */
export class InvalidParam
  extends /* @__PURE__ */ TaggedError("InvalidParam")<{
    param: string;
    message: string;
  }> {}

/** The `input` schema of the route refused your `json`. Nothing was sent. A bad answer is a `SchemaError`. */
export class InvalidInput
  extends /* @__PURE__ */ TaggedError("InvalidInput")<{
    issues: ReadonlyArray<StandardSchemaV1.Issue>;
    message: string;
  }> {}
