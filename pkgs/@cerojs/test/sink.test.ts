import { createServer } from "node:http";
import type { AddressInfo } from "node:net";
import * as Sentry from "@sentry/cloudflare";
import { ROOT_CONTEXT, trace } from "@opentelemetry/api";
import { OTLPLogExporter } from "@opentelemetry/exporter-logs-otlp-http";
import { LoggerProvider, SimpleLogRecordProcessor } from "@opentelemetry/sdk-logs";
import { afterEach, describe, expect, it, vi } from "vite-plus/test";
import { TaggedError } from "cerojs";
import { Logger, Sink, type LogRecord } from "cerojs/logging";
import { sink as otlp } from "cerojs/logging/sink/otlp";
import { sink as sentry } from "cerojs/logging/sink/sentry";
import { sinkContract } from "./support/sink-contract.ts";

afterEach(() => void vi.restoreAllMocks());

const at = (ms: number, message = "m"): LogRecord => ({
  timestamp: new Date(ms).toISOString(),
  level: "info",
  message,
});

describe("Sink.console", () => {
  sinkContract(() => {
    const lines: unknown[] = [];
    for (const method of ["debug", "info", "warn", "error"] as const)
      vi.spyOn(console, method).mockImplementation((line) => void lines.push(line));
    return {
      sink: Sink.console(),
      received: () => JSON.stringify(lines),
      failing: (cause) =>
        Sink.console({
          format: () => {
            throw cause;
          },
        }),
    };
  });

  it("prints what a custom format returns", () => {
    const info = vi.spyOn(console, "info").mockImplementation(() => {});
    Logger.make({
      sink: Sink.console({ format: ({ level, message }) => `${level}: ${message}` }),
    }).info("hi");
    expect(info).toHaveBeenCalledExactlyOnceWith("info: hi");
  });
});

describe("sink/sentry", () => {
  sinkContract(() => {
    const captured: unknown[] = [];
    const capture = (what: unknown, context: unknown) => {
      captured.push(
        what instanceof Error ? [what.name, what.message, what.stack, what.cause] : what,
        context,
      );
    };
    const fail = (cause: Error) => () => {
      throw cause;
    };
    return {
      sink: sentry({ captureException: capture, captureMessage: capture }, { level: "trace" }),
      received: () => JSON.stringify(captured),
      failing: (cause) => sentry({ captureException: fail(cause), captureMessage: fail(cause) }),
    };
  });

  it("makes issues with the real SDK: exceptions with frames and causes, messages, and nothing below error", async () => {
    const envelopes: string[] = [];
    const waiting: Promise<unknown>[] = [];
    class StorageFailed extends TaggedError("StorageFailed")<{
      key: string;
      token: string;
      cause: unknown;
    }> {}

    const worker = Sentry.withSentry(
      () => ({
        dsn: "https://public@example.com/1",
        transport: (options) =>
          Sentry.createTransport(options, async (request) => {
            envelopes.push(
              typeof request.body === "string"
                ? request.body
                : new TextDecoder().decode(request.body),
            );
            return { statusCode: 200 };
          }),
      }),
      {
        async fetch() {
          const log = Logger.make({ sink: sentry(Sentry), redact: ["token"] }).child("r2");
          log.warn("not an issue");
          log.fatal("no error here", { a: 1 });
          log.error("Upload failed", {
            file: "a.png",
            error: StorageFailed.make({
              key: "k9",
              token: "s3cret",
              cause: new TypeError("disk full"),
            }),
          });
          return new Response("ok");
        },
      },
    );
    const context = {
      waitUntil: (promise: Promise<unknown>) => void waiting.push(promise),
      passThroughOnException() {},
      props: {},
    };
    await (worker.fetch as Function)(new Request("https://example.com/"), {}, context);
    while (waiting.length > 0) await waiting.pop();

    const events = envelopes
      .flatMap((text) => text.split("\n").map((line) => JSON.parse(line)))
      .filter((item) => item.message || item.exception);
    expect(events).toHaveLength(2);
    expect(events.find((event) => event.message)).toMatchObject({
      message: "no error here",
      level: "fatal",
      tags: { category: "r2" },
      extra: { a: 1 },
    });
    const issue = events.find((event) => !event.message);
    expect(issue).toMatchObject({
      level: "error",
      tags: { category: "r2" },
      extra: {
        log: "Upload failed",
        file: "a.png",
        error: { _tag: "StorageFailed", key: "k9", token: "[Redacted]" },
      },
    });
    const byType = Object.fromEntries(
      issue.exception.values.map((value: any) => [value.type, value]),
    );
    expect(Object.keys(byType).sort()).toEqual(["StorageFailed", "TypeError"]);
    expect(byType.TypeError.value).toBe("disk full");
    // The frames of where it failed, not of the sink that rebuilt it.
    expect(byType.StorageFailed.stacktrace.frames.at(-1).filename).not.toContain("logging/sink/");
    expect(JSON.stringify(byType.StorageFailed.stacktrace)).toContain("sink.test.ts");
    expect(JSON.stringify(events)).not.toContain("s3cret");
  });
});

describe("sink/otlp", () => {
  const url = "https://collector.example/v1/logs";
  const target = { url, service: "app" };

  function collector(respond: () => Response = () => new Response("{}")) {
    const requests: { url: string; headers: Headers; text: string }[] = [];
    const send = async (url: string | URL, init: RequestInit) => {
      requests.push({
        url: String(url),
        headers: new Headers(init.headers),
        text: String(init.body),
      });
      return respond();
    };
    return { requests, send };
  }

  sinkContract(() => {
    const { requests, send } = collector();
    return {
      sink: otlp({ ...target, fetch: send }),
      received: () => requests.map((request) => request.text).join("\n"),
      failing: (cause) =>
        otlp({ ...target, retry: { times: 0 }, fetch: () => Promise.reject(cause) }),
    };
  });

  it("sends the same records as the OpenTelemetry SDK", async () => {
    const bodies: any[] = [];
    const server = createServer(async (request, response) => {
      let body = "";
      for await (const chunk of request) body += chunk;
      bodies.push(JSON.parse(body));
      response.setHeader("content-type", "application/json").end("{}");
    });
    await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
    const local = `http://127.0.0.1:${(server.address() as AddressInfo).port}/v1/logs`;
    const span = {
      traceId: "0af7651916cd43dd8448eb211c80319c",
      spanId: "b7ad6b7169203331",
      traceFlags: 1,
    };
    const fields = {
      text: "é",
      int: 42,
      negative: -1,
      float: 1.5,
      big: 1e300,
      yes: true,
      none: null,
      list: [1, "a", [false]],
      nested: { a: { b: 1 } },
      empty: {},
    };
    const provider = new LoggerProvider({
      processors: [new SimpleLogRecordProcessor({ exporter: new OTLPLogExporter({ url: local }) })],
    });
    try {
      for (const [level, severityNumber] of [
        ["trace", 1],
        ["debug", 5],
        ["info", 9],
        ["warn", 13],
        ["error", 17],
        ["fatal", 21],
      ] as const) {
        bodies.length = 0;
        const timestamp = "2026-01-02T03:04:05.678Z";
        await otlp({ url: local, service: "app", span: () => span }).write({
          timestamp,
          level,
          category: ["a", "b"],
          message: "hi",
          ...fields,
        });
        provider.getLogger("cerojs").emit({
          timestamp: new Date(timestamp),
          observedTimestamp: new Date(timestamp),
          severityNumber,
          severityText: level.toUpperCase(),
          body: "hi",
          attributes: { category: "a.b", ...fields },
          context: trace.setSpanContext(ROOT_CONTEXT, span),
        });
        await expect.poll(() => bodies.length).toBe(2);
        const [ours, theirs] = bodies.map((body) => body.resourceLogs[0].scopeLogs[0]);
        delete theirs.logRecords[0].droppedAttributesCount;
        expect(ours).toEqual(theirs);
        const names = bodies.map((body) =>
          body.resourceLogs[0].resource.attributes.find((item: any) => item.key === "service.name"),
        );
        expect(names[0]).toEqual({ key: "service.name", value: { stringValue: "app" } });
        expect(Object.keys(names[1].value)).toEqual(["stringValue"]);
      }
    } finally {
      await provider.shutdown();
      server.close();
    }
  });

  it("sends what is logged together in one request, and the next in another", async () => {
    const { requests, send } = collector();
    const sink = otlp({ ...target, fetch: send });
    await Promise.all([sink.write(at(1, "a")), sink.write(at(2, "b"))]);
    await sink.write(at(3, "c"));
    const messages = requests.map(({ text }) =>
      JSON.parse(text).resourceLogs[0].scopeLogs[0].logRecords.map(
        (record: any) => record.body.stringValue,
      ),
    );
    expect(messages).toEqual([["a", "b"], ["c"]]);
  });

  it("does not make one request wait for the slow one of another", async () => {
    let release = () => {};
    const slow = new Promise<void>((resolve) => {
      release = resolve;
    });
    let calls = 0;
    const sink = otlp({
      ...target,
      fetch: async () => {
        if (++calls === 1) await slow;
        return new Response("{}");
      },
    });
    const first = sink.write(at(1));
    await Promise.resolve();
    await sink.write(at(2));
    expect(calls).toBe(2);
    release();
    await first;
  });

  it("puts an error in the exception attributes, with its causes and its own fields", async () => {
    const { requests, send } = collector();
    const error = Object.assign(
      new Error("no disk", { cause: new TypeError("why", { cause: 7 }) }),
      { code: "E1" },
    );
    let sending: Promise<void> | undefined;
    const sink = otlp({
      ...target,
      headers: { "x-api-key": "k" },
      resource: { region: "ec" },
      fetch: send,
    });
    const log = Logger.make({
      sink,
      waitUntil: (promise) => {
        sending = promise;
      },
    });
    log.info("one");
    log.error("two", { error });
    await sending;
    expect(requests).toHaveLength(1);
    expect(requests[0]!.url).toBe(url);
    expect(requests[0]!.headers.get("x-api-key")).toBe("k");
    const [
      {
        resource,
        scopeLogs: [{ logRecords }],
      },
    ] = JSON.parse(requests[0]!.text).resourceLogs;
    expect(resource.attributes).toContainEqual({ key: "region", value: { stringValue: "ec" } });
    expect(logRecords).toHaveLength(2);
    const values = Object.fromEntries(
      logRecords[1].attributes.map((item: any) => [item.key, item.value]),
    );
    expect(values).toMatchObject({
      "exception.type": { stringValue: "Error" },
      "exception.message": { stringValue: "no disk" },
      error: { kvlistValue: { values: [{ key: "code", value: { stringValue: "E1" } }] } },
    });
    expect(values["exception.stacktrace"].stringValue).toMatch(
      /^Error: no disk\n +at [^]*\nCaused by: TypeError: why\n +at [^]*\nCaused by: 7$/,
    );
  });

  it("tries again with the same records, and gives up after its retries", async () => {
    const { requests, send } = collector(
      () => new Response("{}", { status: requests.length === 3 ? 200 : 503 }),
    );
    const retry = { times: 2, baseMs: 1 };
    await otlp({ ...target, retry, fetch: send }).write(at(1, "kept"));
    expect(requests).toHaveLength(3);
    expect(new Set(requests.map((request) => request.text)).size).toBe(1);

    let tries = 0;
    const down = async () => (tries++, new Response("busy", { status: 503 }));
    await expect(otlp({ ...target, retry, fetch: down }).write(at(1))).rejects.toThrow(
      "OTLP: 503 from collector.example: busy",
    );
    expect(tries).toBe(3);
    tries = 0;
    await expect(
      otlp({ ...target, retry: { times: 0 }, fetch: down }).write(at(1)),
    ).rejects.toThrow("503");
    expect(tries).toBe(1);
  });

  it("tries again by default, but not when the key is wrong", async () => {
    vi.spyOn(Math, "random").mockReturnValue(0);
    for (const [status, expected] of [
      [503, 4],
      [401, 1],
    ] as const) {
      const { requests, send } = collector(() => new Response("no", { status }));
      await expect(otlp({ ...target, fetch: send }).write(at(1))).rejects.toThrow(
        `OTLP: ${status}`,
      );
      expect(requests).toHaveLength(expected);
    }
  });

  it("fails on an error status, and when the collector drops records", async () => {
    const write = (respond: () => Response) =>
      otlp({ ...target, fetch: collector(respond).send }).write(at(1));
    await expect(write(() => new Response("bad key", { status: 401 }))).rejects.toThrow(
      "OTLP: 401 from collector.example: bad key",
    );
    await expect(
      write(() =>
        Response.json({ partialSuccess: { rejectedLogRecords: "2", errorMessage: "too old" } }),
      ),
    ).rejects.toThrow("OTLP: 2 records rejected: too old");
    await write(() => Response.json({ partialSuccess: {} }));
    await write(() => new Response(null, { status: 204 }));
  });
});

describe("Logger with sinks", () => {
  it("gives each sink its own level, under the logger's", () => {
    const seen: string[] = [];
    const sink = (name: string, level?: "debug" | "error"): Sink => ({
      level,
      write: (record) => seen.push(`${name} ${record.level}`),
    });
    const log = Logger.make({
      level: "info",
      sink: [sink("all"), sink("low", "debug"), sink("high", "error")],
    });
    log.debug("m");
    log.info("m");
    log.error("m");
    expect(seen).toEqual(["all info", "low info", "all error", "low error", "high error"]);
    expect(Logger.make({ sink: sink("high", "error") }).isEnabled("warn")).toBe(false);
    expect(Logger.make({ sink: [] }).isEnabled("fatal")).toBe(false);
  });

  it("passes waitUntil a promise that never rejects, only for sinks that send", async () => {
    const error = vi.spyOn(console, "error").mockImplementation(() => {});
    const waitUntil = vi.fn((_sending: Promise<void>) => {});
    Logger.make({
      waitUntil,
      sink: [{ write: () => 1 }, { write: () => Promise.reject(new Error("down")) }],
    }).info("m");
    expect(waitUntil).toHaveBeenCalledOnce();
    await expect(waitUntil.mock.calls[0]![0]).resolves.toBeUndefined();
    expect(error).toHaveBeenCalledOnce();
  });

  it("survives a waitUntil that throws, as outside a request", () => {
    vi.spyOn(console, "error").mockImplementation(() => {});
    const log = Logger.make({
      waitUntil: () => {
        throw new Error("no request");
      },
      sink: { write: async () => {} },
    });
    expect(() => log.info("m")).not.toThrow();
  });
});
