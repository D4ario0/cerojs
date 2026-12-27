import { parse, stringify, type JsonError } from "../encoding/json.ts";
import { Result, type AsyncResult } from "../result.ts";
import {
  parseAsync,
  type InferOutput,
  type SchemaError,
  type StandardSchemaV1,
} from "../schema.ts";
import { AbortError, FetchError, StatusError, TimeoutError } from "./errors.ts";

/** How to try again. With `{ times: 3 }` it sends up to 4 requests, all within `timeoutMs`. */
export interface Retry {
  /** How many times to try again after the first. */
  readonly times: number;
  /** The longest first wait. Each next one can be twice as long. Default: 250. */
  readonly baseMs?: number;
  /** The longest wait of all. Default: 30,000. */
  readonly maxMs?: number;
}

/** Those of `fetch`, and these. */
export type HttpOptions = Omit<RequestInit, "method" | "body" | "signal"> & {
  /**
   * Stops the request, its retries, their waits and reading the body, with an `AbortError`. Pass the
   * `signal` of an `AbortController`. In an `HttpClient`, those of the client, the route and the call all count.
   */
  readonly signal?: AbortSignal | null;
  /** For everything: the retries, their waits and reading the body. Default: none. */
  readonly timeoutMs?: number;
  /**
   * Try again when there is no answer, or it is a 408, 429, 500, 502, 503 or 504. Waits are random up to
   * a limit that doubles, so clients do not come back all at once. A `Retry-After` of the server is
   * followed, and if it asks for longer than `maxMs` its answer is final.
   *
   * A `post` or `patch` can arrive twice, so it needs an `Idempotency-Key` header to retry.
   */
  readonly retry?: Retry;
  /** Give any status back as a success, instead of a `StatusError` when it is not 2xx. */
  readonly anyStatus?: boolean;
  /** What to send with, such as a service binding: `(url, init) => env.USERS.fetch(url, init)`. */
  readonly fetch?: (url: string | URL, init: RequestInit) => Promise<Response>;
} & (
    | { readonly body?: BodyInit | null; readonly json?: undefined }
    /** Sent as JSON, with its `content-type` unless you set one. */
    | { readonly json: unknown; readonly body?: undefined }
  );

type CallError<O> =
  | FetchError
  | TimeoutError
  | AbortError
  | (O extends { readonly anyStatus: true } ? never : StatusError);

/** The `Response` on its way, as an `AsyncResult`. Await it as it is, or say how to read the body. */
export type HttpCall<E> = AsyncResult<Response, E> & {
  /** Read the body as JSON and check it with a schema. */
  json<S extends StandardSchemaV1>(
    schema: S,
  ): AsyncResult<
    InferOutput<S>,
    E | FetchError | TimeoutError | AbortError | JsonError | SchemaError
  >;
  /** Read the body as text. */
  text(): AsyncResult<string, E | FetchError | TimeoutError | AbortError>;
  /** Read the body as bytes. */
  bytes(): AsyncResult<Uint8Array<ArrayBuffer>, E | FetchError | TimeoutError | AbortError>;
};

const TRANSIENT = new Set([408, 429, 500, 502, 503, 504]);

/** `twice` accepts that a retried `POST` can arrive twice, without an `Idempotency-Key`. */
export function call<const O extends HttpOptions>(
  method: string,
  url: string | URL,
  options: O,
  { twice = false }: { readonly twice?: boolean } = {},
): HttpCall<CallError<O>> {
  const {
    timeoutMs,
    retry,
    anyStatus,
    json,
    fetch: send,
    signal: caller,
    ...rest
  } = options as HttpOptions;
  // An option that makes no sense throws here, and is the failure of the call. Nothing is sent.
  const setup = Result.try(
    () => {
      const headers = new Headers(rest.headers);
      if (json !== undefined && !headers.has("content-type"))
        headers.set("content-type", "application/json");
      if (retry) checkRetry(retry, rest.body);
      if (retry && !twice && canArriveTwice(method, headers))
        throw new TypeError(
          `a ${method} can arrive twice when it is retried. Send an Idempotency-Key header, or do not retry`,
        );
      if (timeoutMs !== undefined && !(timeoutMs > 0))
        throw new TypeError(`timeoutMs is ${timeoutMs}, and must be more than 0`);
      const body = json === undefined ? Result.ok(rest.body) : stringify(json);
      if (!body.ok) throw body.error;

      const timer = timeoutMs === undefined ? undefined : AbortSignal.timeout(timeoutMs);
      const signals = [caller, timer].filter((signal) => signal != null);
      const signal = signals.length > 1 ? AbortSignal.any(signals) : signals[0];
      const init: RequestInit = { ...rest, method, headers, signal, body: body.value };
      return { init, signal, timer };
    },
    (cause: unknown) => notSent(method, url, cause),
  );
  const signal = setup.ok ? setup.value.signal : undefined;
  const timer = setup.ok ? setup.value.timer : undefined;

  const failure = (cause: unknown): FetchError | TimeoutError | AbortError => {
    if (!signal?.aborted) return notSent(method, url, cause);
    return timer?.aborted && signal.reason === timer.reason
      ? TimeoutError.make({
          timeoutMs: timeoutMs!,
          message: `${method} ${hostOf(url)} took more than ${timeoutMs} ms`,
        })
      : AbortError.make({ cause: signal.reason, message: `${method} ${hostOf(url)} was aborted` });
  };

  const response = Result.fromAsync(async () => {
    if (!setup.ok) return setup;
    const { init } = setup.value;
    for (let retries = 0; ; retries++) {
      const answer = await Result.try(
        async () => (send ? send(url, init) : fetch(url, init)),
        failure,
      );
      if (retry && retries < retry.times && !signal?.aborted) {
        const wait = waitBefore(retries, retry, answer);
        if (wait !== undefined) {
          if (answer.ok) answer.value.body?.cancel().catch(() => {}); // frees the connection
          const waited = await Result.try(() => sleep(wait, signal), failure);
          if (!waited.ok) return waited;
          continue;
        }
      }
      if (!answer.ok || anyStatus || answer.value.ok) return answer;
      const { status } = answer.value;
      return StatusError.fail({
        status,
        response: answer.value,
        message: `${method} ${hostOf(url)} answered ${status}`,
      });
    }
  }) as AsyncResult<Response, CallError<O>>;

  const read = <T>(body: (response: Response) => Promise<T>) =>
    response.flatMap((value) => Result.try(() => body(value), failure)) as AsyncResult<
      T,
      CallError<O>
    >;
  return Object.assign(response, {
    json: <S extends StandardSchemaV1>(schema: S) =>
      read((body) => body.text())
        .flatMap(parse)
        .flatMap((value) => parseAsync(schema, value)),
    text: () => read((body) => body.text()),
    bytes: () => read(async (body) => new Uint8Array(await body.arrayBuffer())),
  }) as HttpCall<CallError<O>>;
}

function checkRetry({ times, baseMs = 0, maxMs = 0 }: Retry, body: unknown): void {
  if (!Number.isInteger(times) || times < 0 || !(baseMs >= 0) || !(maxMs >= 0)) {
    throw new TypeError("retry needs a whole number of times, and waits of 0 or more");
  }
  if (body instanceof ReadableStream)
    throw new TypeError("a stream can be sent only once, so it cannot be retried");
}

/** How long to wait before trying again, or `undefined` if this answer is final. */
function waitBefore(
  retries: number,
  { baseMs = 250, maxMs = 30_000 }: Retry,
  answer: Result<Response, unknown>,
): number | undefined {
  if (answer.ok) {
    if (!TRANSIENT.has(answer.value.status)) return undefined;
    const asked = retryAfter(answer.value.headers.get("retry-after"));
    if (asked !== undefined) return asked <= maxMs ? asked : undefined;
  }
  return Math.random() * Math.min(maxMs, baseMs * 2 ** retries);
}

/** `Retry-After` in milliseconds. It is a number of seconds or a date. */
function retryAfter(header: string | null): number | undefined {
  if (!header) return undefined;
  const ms = /^\d+$/.test(header) ? Number(header) * 1000 : Date.parse(header) - Date.now();
  return Number.isNaN(ms) ? undefined : Math.max(0, ms);
}

const sleep = (ms: number, signal: AbortSignal | undefined): Promise<void> =>
  new Promise((resolve, reject) => {
    const stop = () => {
      clearTimeout(timer);
      reject(signal!.reason);
    };
    const timer = setTimeout(() => {
      signal?.removeEventListener("abort", stop);
      resolve();
    }, ms);
    signal?.addEventListener("abort", stop, { once: true });
  });

/** For messages. The rest of a URL can carry secrets. */
const hostOf = (url: string | URL): string => URL.parse(url)?.host ?? "(relative or invalid URL)";

const messageOf = (cause: unknown): string =>
  cause instanceof Error ? cause.message : String(cause);

/** Whether a retry can do it twice, with nothing that lets the server know. */
export const canArriveTwice = (method: string, headers: Headers): boolean =>
  (method === "POST" || method === "PATCH") && !headers.has("idempotency-key");

/** The request did not go out, or got no answer. */
export const notSent = (method: string, url: string | URL, cause: unknown): FetchError =>
  FetchError.make({ cause, message: `${method} ${hostOf(url)} failed: ${messageOf(cause)}` });

const verb =
  (method: string) =>
  // Without a default for O: with `{}`, the parameters of a `fetch` written inline have no types.
  <const O extends HttpOptions>(url: string | URL, options: O = {} as O): HttpCall<CallError<O>> =>
    call(method, url, options);

/**
 * Send a request. It takes the options of `fetch`, with `json`, `timeoutMs` and `retry` on top. The result
 * is the native `Response`, or call `json`, `text` or `bytes` to read it. A status other than 2xx is a
 * `StatusError`.
 *
 * @example
 * ```ts
 * import { Http } from "cerojs/http";
 * import * as v from "valibot";
 *
 * const Order = v.object({ id: v.string(), total: v.number() });
 *
 * const created = await Http.post("https://api.example.com/orders", {
 *   json: order,
 *   headers: { authorization: `Bearer ${token}` },
 * }).json(Order);
 *
 * const response = await Http.get(url); // Result<Response, ...>
 * ```
 */
export const Http = {
  /** Ask for something. */
  get: verb("GET"),
  /** Ask only for the status and the headers. */
  head: verb("HEAD"),
  /**
   * Create something, or start an action. To `retry` it, send an `Idempotency-Key` header: without one it is a `FetchError`,
   * and nothing is sent.
   */
  post: verb("POST"),
  /** Replace something. Sending it twice leaves the same, so it can `retry`. */
  put: verb("PUT"),
  /** Change part of something. To `retry` it, send an `Idempotency-Key` header, as with `post`. */
  patch: verb("PATCH"),
  /** Remove something. It can `retry`, and then a 404 can mean that the first try worked. */
  delete: verb("DELETE"),
};
