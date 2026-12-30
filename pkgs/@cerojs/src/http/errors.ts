import type { StandardSchemaV1 } from "../schema.ts";
import { TaggedError } from "../tagged-error.ts";

/**
 * The request got no response, or reading the body failed. Causes include a bad URL, no connection and a failed TLS
 * handshake.
 *
 * An invalid option, such as `timeoutMs: 0`, also gives a `FetchError`. In that case the client sends nothing.
 */
export class FetchError
  extends /* @__PURE__ */ TaggedError("FetchError")<{
    cause: unknown;
    message: string;
  }> {}

/** `timeoutMs` elapsed while waiting for the response, between retries or while reading the body. */
export class TimeoutError
  extends /* @__PURE__ */ TaggedError("TimeoutError")<{
    timeoutMs: number;
    message: string;
  }> {}

/** The `signal` you passed aborted. `cause` holds the abort reason of the signal. */
export class AbortError
  extends /* @__PURE__ */ TaggedError("AbortError")<{
    cause: unknown;
    message: string;
  }> {}

/** The server answered with a status other than 2xx. The client did not read the body of `response`. */
export class StatusError
  extends /* @__PURE__ */ TaggedError("StatusError")<{
    status: number;
    response: Response;
    message: string;
  }> {}

/** A `params` value for a `{name}` in the path is missing, empty, `.`, `..` or has a lone surrogate. The client sent nothing. */
export class InvalidParam
  extends /* @__PURE__ */ TaggedError("InvalidParam")<{
    param: string;
    message: string;
  }> {}

/** The `input` schema of the route rejected your `json`, and the client sent nothing. A response that fails `output` is a `SchemaError`. */
export class InvalidInput
  extends /* @__PURE__ */ TaggedError("InvalidInput")<{
    issues: ReadonlyArray<StandardSchemaV1.Issue>;
    message: string;
  }> {}
