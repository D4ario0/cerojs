/**
 * Your logs in any service that takes OpenTelemetry.
 *
 * Grafana Cloud, Honeycomb, CloudWatch and many others take the same format, so changing service is changing a
 * URL. It only needs `fetch`, with no SDK.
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

/** Where to send the logs, and as whom. */
export interface OtlpOptions {
  /** The full address, which usually ends in `/v1/logs`. */
  readonly url: string;
  /** Such as the API key of the service that receives the logs. */
  readonly headers?: Readonly<Record<string, string>>;
  /** The name of your app, sent as `service.name`. */
  readonly service: string;
  /** More about where the logs come from, such as `{ "deployment.environment.name": "production" }`. */
  readonly resource?: Fields;
  /** The lowest level this sink gets. */
  readonly level?: Level;
  /**
   * The span a record belongs to, read as it is written. With the OpenTelemetry API:
   * `() => trace.getActiveSpan()?.spanContext()`.
   */
  readonly span?: () =>
    | { readonly traceId: string; readonly spanId: string; readonly traceFlags?: number }
    | undefined;
  /** What to send with, such as a service binding: `(url, init) => env.COLLECTOR.fetch(url, init)`. Default: the global `fetch`. */
  readonly fetch?: HttpOptions["fetch"];
  /**
   * What to do when the collector does not take them. Default: `{ times: 3, baseMs: 500, maxMs: 5_000 }`.
   * If it did take them and only its answer was lost, they arrive twice. `{ times: 0 }` loses them instead.
   */
  readonly retry?: Retry;
}

/**
 * Send records to anything that takes OpenTelemetry logs, as OTLP over HTTP in JSON. An error in a field
 * becomes the `exception.*` attributes, with its causes in the stack trace.
 *
 * Those logged without an `await` in between go in one request. All its tries together have 20 seconds.
 * No request waits for the logs of another, so give the logger `waitUntil` to finish sending after the response.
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

/** A collector can answer 200 and still drop some records. */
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
