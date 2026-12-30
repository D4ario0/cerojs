/**
 * Send your logs to any service that accepts OpenTelemetry logs.
 *
 * Grafana Cloud, Honeycomb, CloudWatch and many other services accept this format, so to change service you
 * change the URL and `headers`. The sink needs only `fetch`, and no SDK.
 * @module
 */

import { call, type HttpOptions, type Retry } from "../../http/http.ts";
import type { Fields } from "../logger.ts";
import { isPlainError, takeError, type Level, type LogRecord, type PlainError } from "../record.ts";
import type { Sink } from "../sink.ts";
import { batchPerTick } from "./batch.ts";

const SEVERITY = { trace: 1, debug: 5, info: 9, warn: 13, error: 17, fatal: 21 } as const;
/** Under the 30 seconds that `waitUntil` has on Workers. */
const TIMEOUT_MS = 20_000;
const RETRY: Retry = { times: 3, baseMs: 500, maxMs: 5_000 };

/** The options of the OTLP `sink`. */
export interface OtlpOptions {
  /** The full URL of the logs endpoint, which usually ends in `/v1/logs`. */
  readonly url: string;
  /** Extra request headers, such as the API key of the log service. */
  readonly headers?: Readonly<Record<string, string>>;
  /** The name of your app, sent as `service.name`. */
  readonly service: string;
  /** More resource attributes about the source, such as `{ "deployment.environment.name": "production" }`. */
  readonly resource?: Fields;
  /** The lowest level that this sink receives. Default: all levels. */
  readonly level?: Level;
  /**
   * Returns the span of the current record. The sink calls it when it receives each record. With the OpenTelemetry API:
   * `() => trace.getActiveSpan()?.spanContext()`.
   */
  readonly span?: () =>
    | { readonly traceId: string; readonly spanId: string; readonly traceFlags?: number }
    | undefined;
  /** The function that sends the request, such as a service binding: `(url, init) => env.COLLECTOR.fetch(url, init)`. Default: the global `fetch`. */
  readonly fetch?: HttpOptions["fetch"];
  /**
   * How to retry when the collector does not respond or answers 408, 429, 500, 502, 503 or 504. Default:
   * `{ times: 3, baseMs: 500, maxMs: 5_000 }`.
   *
   * If the collector stored the records and only its response was lost, a retry stores them twice. With
   * `{ times: 0 }`, you lose the records of a failed request instead.
   */
  readonly retry?: Retry;
}

/**
 * Send records as OpenTelemetry logs, with OTLP over HTTP in JSON. The first error among the fields becomes the
 * `exception.*` attributes, with its causes in the stack trace.
 *
 * Records that you log before the next microtask go in one request. All tries of one request together have 20
 * seconds. No request waits for later records, so give the logger `waitUntil` to finish sending after the response.
 *
 * A collector can fail to respond, refuse the request or reject some records. None of these breaks your code. The
 * logger reports the failure to `console.error`, and you lose the affected records.
 *
 * ```ts
 * import { sink as otlp } from "cerojs/logging/sink/otlp";
 *
 * Logger.make({ sink: [Sink.console(), otlp({ url, service: "billing" })], waitUntil });
 * ```
 */
export function sink(options: OtlpOptions): Sink {
  const { url, headers, service, resource, level, span, fetch, retry = RETRY } = options;
  const send = batchPerTick<object>(async (logRecords) => {
    const body = JSON.stringify({
      resourceLogs: [
        {
          resource: { attributes: attributes({ "service.name": service, ...resource }) },
          scopeLogs: [{ scope: { name: "cerojs" }, logRecords }],
        },
      ],
    });
    const answer = await call(
      "POST",
      url,
      {
        headers: { ...headers, "content-type": "application/json" },
        body,
        timeoutMs: TIMEOUT_MS,
        retry,
        fetch,
      },
      { twice: true },
    ).text();
    const text = await answer.match({
      Ok: (text) => text,
      StatusError: async ({ status, response }) => {
        const why = await response.text().catch(() => "");
        throw new Error(`OTLP: ${status} from ${new URL(url).host}: ${why.slice(0, 500)}`);
      },
      Unknown: ({ cause }) => {
        throw cause;
      },
    });
    const rejected = rejection(text);
    if (rejected) throw new Error(`OTLP: ${rejected}`);
  });
  return {
    level,
    write(record) {
      const { traceId, spanId, traceFlags: flags } = span?.() ?? {};
      return send({ ...toOtlp(record), traceId, spanId, flags });
    },
  };
}

function toOtlp({ timestamp, level, category, message, ...fields }: LogRecord): object {
  const time = `${Date.parse(timestamp)}000000`; // nanoseconds
  const found = takeError(fields);
  return {
    timeUnixNano: time,
    observedTimeUnixNano: time,
    severityNumber: SEVERITY[level],
    severityText: level.toUpperCase(),
    body: { stringValue: message },
    attributes: attributes({
      ...(category && { category: category.join(".") }),
      ...(found ? found.rest : fields),
      ...(found && {
        "exception.type": found.error.name,
        "exception.message": found.error.message,
        "exception.stacktrace": stackTrace(found.error),
      }),
    }),
  };
}

const stackTrace = ({ stack, cause }: PlainError): string =>
  cause === undefined
    ? stack
    : `${stack}\nCaused by: ${isPlainError(cause) ? stackTrace(cause) : JSON.stringify(cause)}`;

const attributes = (fields: Fields) =>
  Object.entries(fields).map(([key, value]) => ({ key, value: anyValue(value) }));

/** The value as an OTLP `AnyValue`. Records hold JSON data only. */
function anyValue(value: unknown): object {
  if (typeof value === "string") return { stringValue: value };
  if (typeof value === "boolean") return { boolValue: value };
  if (typeof value === "number")
    return Number.isSafeInteger(value) ? { intValue: value } : { doubleValue: value };
  if (Array.isArray(value)) return { arrayValue: { values: value.map(anyValue) } };
  if (value) return { kvlistValue: { values: attributes(value as Fields) } };
  return {};
}

/** A collector can answer 200 and still reject some records. */
function rejection(text: string): string | undefined {
  try {
    const { rejectedLogRecords, errorMessage } = JSON.parse(text).partialSuccess;
    return Number(rejectedLogRecords) > 0
      ? `${rejectedLogRecords} records rejected: ${errorMessage}`
      : undefined;
  } catch {
    return undefined; // an empty body, or no `partialSuccess`
  }
}
