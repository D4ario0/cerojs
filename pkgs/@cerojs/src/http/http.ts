import { parse, stringify, type JsonError } from "../encoding/json.ts";
import { Result, type AsyncResult } from "../result.ts";
import {
  parseAsync,
  type InferOutput,
  type SchemaError,
  type StandardSchemaV1,
} from "../schema.ts";
import { AbortError, FetchError, StatusError, TimeoutError } from "./errors.ts";

/** How to retry. With `{ times: 3 }` the client sends up to 4 requests. `timeoutMs` covers all of them together. */
export interface Retry {
  /** The number of retries after the first request. */
  readonly times: number;
  /** The upper limit of the first random wait, in milliseconds. The limit doubles for each later retry. Default: 250. */
  readonly baseMs?: number;
  /** The upper limit of every wait, in milliseconds. Default: 30,000. */
  readonly maxMs?: number;
}

/** The options of `fetch` without `method`, plus the options below. */
export type HttpOptions = Omit<RequestInit, "method" | "body" | "signal"> & {
  /**
   * Aborting stops the request, the retries, the waits and the body read, with an `AbortError`. Pass the
   * `signal` of an `AbortController`. In an `HttpClient`, the signals of the client, the route and the call all apply.
   */
  readonly signal?: AbortSignal | null;
  /** The time limit in milliseconds for the whole call: all requests, waits and the body read. Default: none. */
  readonly timeoutMs?: number;
  /**
   * Retry after no response, or after status 408, 429, 500, 502, 503 or 504. Each wait has a random length, up to
   * a limit that doubles, so clients do not all retry at once. Default: no retry.
   *
   * If the server sends `Retry-After`, the client waits that long instead. If `Retry-After` is longer than `maxMs`,
   * the client does not retry and keeps that response.
   *
   * A retried `post` or `patch` can arrive twice, so `retry` requires an `Idempotency-Key` header for them.
   */
  readonly retry?: Retry;
  /** If `true`, every status is a success. By default, a status other than 2xx is a `StatusError`. */
  readonly anyStatus?: boolean;
  /**
   * The function that sends the request, for example a service binding: `(url, init) => env.USERS.fetch(url, init)`.
   * Pass `init` to the underlying call, because the timeout and the `signal` reach your function only through `init`.
   * Default: the global `fetch`.
   */
  readonly fetch?: (url: string | URL, init: RequestInit) => Promise<Response>;
} & (
    | { readonly body?: BodyInit | null; readonly json?: undefined }
    /** The client sends `json` as JSON and sets `content-type: application/json`, unless you set `content-type`. */
    | { readonly json: unknown; readonly body?: undefined }
  );

type CallError<O> =
  | FetchError
  | TimeoutError
  | AbortError
  | (O extends { readonly anyStatus: true } ? never : StatusError);

/**
 * The pending `Response`, as an `AsyncResult`. Await it to get the `Response`, or call `json`, `text` or `bytes`.
 *
 * You can read the body only once. A second `json`, `text` or `bytes` on the same `HttpCall` fails with a `FetchError`.
 * `timeoutMs` starts when you make the request, so a late body read can also time out.
 */
export type HttpCall<E> = AsyncResult<Response, E> & {
  /**
   * Read the body as JSON and validate it with a schema. A body that is not JSON, including the empty body of a 204,
   * is a `JsonError`. JSON that the schema rejects is a `SchemaError`.
   */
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

/** `twice: true` allows `retry` on a `POST` or `PATCH` without an `Idempotency-Key`, so the request can arrive twice. */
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
  // An invalid option throws here and becomes the `FetchError` of the call. The client sends nothing.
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

/** The wait before the next retry in milliseconds, or `undefined` if the client keeps this response. */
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

/** The host of the URL, for error messages. The other parts of a URL can contain secrets. */
const hostOf = (url: string | URL): string => URL.parse(url)?.host ?? "(relative or invalid URL)";

const messageOf = (cause: unknown): string =>
  cause instanceof Error ? cause.message : String(cause);

/** Whether the server cannot detect a repeated request: a `POST` or `PATCH` without `Idempotency-Key`. */
export const canArriveTwice = (method: string, headers: Headers): boolean =>
  (method === "POST" || method === "PATCH") && !headers.has("idempotency-key");

/** A `FetchError` for a request that the client did not send or that failed. */
export const notSent = (method: string, url: string | URL, cause: unknown): FetchError =>
  FetchError.make({ cause, message: `${method} ${hostOf(url)} failed: ${messageOf(cause)}` });

const verb =
  (method: string) =>
  // Without a default for O: with `{}`, the parameters of a `fetch` written inline have no types.
  <const O extends HttpOptions>(url: string | URL, options: O = {} as O): HttpCall<CallError<O>> =>
    call(method, url, options);

/**
 * Send a request. Each method takes the options of `fetch`, plus `json`, `timeoutMs`, `retry` and `anyStatus`.
 * Await the call to get the native `Response`, or call `json`, `text` or `bytes` to read the body.
 *
 * | Failure | Error |
 * | --- | --- |
 * | Status other than 2xx | `StatusError` |
 * | No response | `FetchError` |
 * | `timeoutMs` elapsed | `TimeoutError` |
 * | Your `signal` aborted | `AbortError` |
 *
 * By default there is no timeout and no retry.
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
  /** Send a `GET` request, to read a resource. */
  get: verb("GET"),
  /** Send a `HEAD` request, to get only the status and the headers. */
  head: verb("HEAD"),
  /**
   * Send a `POST` request, to create a resource or start an action. To use `retry`, send an `Idempotency-Key` header.
   * Without the header, the call fails with a `FetchError` and the client sends nothing.
   */
  post: verb("POST"),
  /** Send a `PUT` request, to replace a resource. A repeated `PUT` gives the same state, so `retry` needs no header. */
  put: verb("PUT"),
  /** Send a `PATCH` request, to change part of a resource. To use `retry`, send an `Idempotency-Key` header, as with `post`. */
  patch: verb("PATCH"),
  /** Send a `DELETE` request. `retry` needs no header. After a retry, a 404 can mean that an earlier try deleted the resource. */
  delete: verb("DELETE"),
};
