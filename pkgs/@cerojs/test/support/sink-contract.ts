import { expect, it } from "vite-plus/test";
import { Logger, type LogRecord, type Sink } from "cerojs/logging";

interface Harness {
  /** The sink, on a client that works. It takes every level. */
  readonly sink: Sink;
  /** Everything that reached the other side, as text. */
  received(): string;
  /** The same sink on a client that fails with `cause`. */
  failing(cause: Error): Sink;
}

const record: LogRecord = {
  timestamp: "2026-01-02T03:04:05.678Z",
  level: "error",
  category: ["http", "panel"],
  message: "it broke",
  requestId: "r1",
  error: {
    name: "StorageFailed",
    message: "no disk",
    stack: "StorageFailed: no disk\n    at save (a.js:1:2)",
    key: "k9",
  },
};

function freeze<T>(value: T): T {
  if (typeof value === "object" && value !== null)
    Object.values(Object.freeze(value)).forEach(freeze);
  return value;
}

/** What every sink does, whatever it writes to. */
export function sinkContract(setup: () => Harness): void {
  it("delivers the message, the fields and the error by the time its promise settles", async () => {
    const { sink, received } = setup();
    await sink.write(freeze(structuredClone(record)));
    for (const part of ["it broke", "r1", "no disk", "StorageFailed", "k9", "panel"])
      expect(received()).toContain(part);
  });

  it("takes every level, without a category or fields", async () => {
    const { sink, received } = setup();
    for (const level of ["trace", "debug", "info", "warn", "error", "fatal"] as const) {
      await sink.write(freeze({ timestamp: record.timestamp, level, message: `at ${level}` }));
      expect(received()).toContain(`at ${level}`);
    }
  });

  it("gets nothing that redact hides", async () => {
    const { sink, received } = setup();
    const sending: Promise<void>[] = [];
    const log = Logger.make({
      sink,
      level: "trace",
      redact: ["password"],
      waitUntil: (promise) => sending.push(promise),
    });
    const secret = { password: "s3cret" };
    log.error("it broke", {
      ...secret,
      error: Object.assign(
        new Error("no disk", { cause: Object.assign(new Error("why"), secret) }),
        secret,
      ),
    });
    await Promise.all(sending);
    expect(received()).toContain("it broke");
    expect(received()).not.toContain("s3cret");
  });

  it("lets a failure of the client out, for the logger to report", async () => {
    const cause = new Error("client down");
    const error = await (async () => setup().failing(cause).write(record))().then(
      () => undefined,
      (error: Error) => error,
    );
    expect([error, error?.cause]).toContain(cause);
  });
}
