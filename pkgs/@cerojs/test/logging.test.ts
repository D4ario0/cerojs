import { AsyncLocalStorage } from "node:async_hooks";
import { inspect } from "node:util";
import { afterEach, describe, expect, it, vi } from "vite-plus/test";
import { Result, TaggedError } from "cerojs";
import { Temporal } from "cerojs/time";
import { Logger, Redacted, Sink, type LogRecord, type Settings } from "cerojs/logging";

afterEach(() => void vi.restoreAllMocks());

function capture(settings: Settings = {}) {
  const lines: LogRecord[] = [];
  return {
    lines,
    log: Logger.make({ sink: { write: (record) => lines.push(record) }, ...settings }),
  };
}

/** The fields a logger writes for one value, under `value`. */
function written(value: unknown, settings: Settings = {}): unknown {
  const { lines, log } = capture(settings);
  log.info("m", { value });
  return lines[0]!.value;
}

const muteConsole = (method: "debug" | "info" | "warn" | "error") =>
  vi.spyOn(console, method).mockImplementation(() => {});

class StorageFailed extends TaggedError("StorageFailed")<{ key: string; cause: unknown }> {}

describe("Logger", () => {
  it("writes one flat record", () => {
    const { lines, log } = capture({ fields: { service: "billing" } });
    log.child("http").child("panel").warn("request", { status: 401 });
    expect(lines).toEqual([
      {
        timestamp: expect.stringMatching(/^\d{4}-.*Z$/),
        level: "warn",
        category: ["http", "panel"],
        message: "request",
        service: "billing",
        status: 401,
      },
    ]);
  });

  it("has a method per level, filtered by the minimum", () => {
    const { lines, log } = capture({ level: "warn" });
    for (const level of ["trace", "debug", "info", "warn", "error", "fatal"] as const) {
      log[level]("method");
      log.log(level, "log");
    }
    expect(lines.map((line) => line.level)).toEqual([
      "warn",
      "warn",
      "error",
      "error",
      "fatal",
      "fatal",
    ]);
    expect([log.isEnabled("info"), log.isEnabled("warn")]).toEqual([false, true]);
    expect(Logger.make({ level: "none" }).isEnabled("fatal")).toBe(false);
  });

  it("uses the default for a level that does not exist, and says so", () => {
    const console = vi.spyOn(globalThis.console, "error").mockImplementation(() => {});
    const lines: LogRecord[] = [];
    const write = (record: LogRecord) => void lines.push(record);
    const typo = "verbose" as "debug";
    const log = Logger.make({ level: typo, sink: { write } });
    expect([log.isEnabled("debug"), log.isEnabled("info")]).toEqual([false, true]);
    Logger.make({ level: "trace", sink: { level: typo, write } }).trace("all");
    expect(lines.map((line) => line.message)).toEqual(["all"]);
    expect(console.mock.calls).toEqual([
      [expect.stringContaining("Unknown level verbose. Using info")],
      [expect.stringContaining("Unknown level verbose. Using trace")],
    ]);
  });

  it("orders fields: settings, context, with, call", () => {
    const { lines, log } = capture({
      fields: { a: 1, b: 1, c: 1, d: 1 },
      context: () => ({ b: 2, c: 2, d: 2 }),
    });
    log.with({ c: 3, d: 3 }).info("m", { d: 4 });
    expect(lines[0]).toMatchObject({ a: 1, b: 2, c: 3, d: 4 });
  });

  it("keeps the context of requests that overlap apart", async () => {
    const request = new AsyncLocalStorage<{ requestId: string }>();
    const { lines, log } = capture({ context: () => request.getStore() });
    await Promise.all(
      ["a", "b"].map((requestId) =>
        request.run({ requestId }, async () => {
          await Promise.resolve();
          log.info(requestId);
        }),
      ),
    );
    log.info("outside");
    expect(lines.map((line) => [line.message, line.requestId])).toEqual([
      ["a", "a"],
      ["b", "b"],
      ["outside", undefined],
    ]);
  });

  it("does not let a field replace the record's own keys", () => {
    const { lines, log } = capture();
    log.info("real", { level: "x", message: "y", timestamp: "z", category: "c" });
    expect(lines[0]).toMatchObject({
      level: "info",
      message: "real",
      "fields.level": "x",
      "fields.message": "y",
      "fields.timestamp": "z",
      "fields.category": "c",
    });
  });

  it("logs a failed result and keeps it", () => {
    const { lines, log } = capture();
    const failed = StorageFailed.fail({ key: "k", cause: new Error("down") });
    expect(failed.tapError(log.with({ id: 7 }).failure("Lookup failed", "error"))).toBe(failed);
    expect(lines[0]).toMatchObject({
      level: "error",
      id: 7,
      error: { _tag: "StorageFailed", key: "k", cause: { message: "down" } },
    });
  });
});

describe("console output", () => {
  it("sends objects to the method of the level", () => {
    const spies = {
      debug: muteConsole("debug"),
      info: muteConsole("info"),
      warn: muteConsole("warn"),
      error: muteConsole("error"),
    };
    const log = Logger.make({ level: "trace" });
    for (const level of ["trace", "debug", "info", "warn", "error", "fatal"] as const)
      log[level]("m", { n: 1 });
    expect(Object.values(spies).map((spy) => spy.mock.calls.length)).toEqual([2, 1, 1, 2]);
    expect(spies.info.mock.calls[0]).toEqual([expect.objectContaining({ level: "info", n: 1 })]);
  });

  it("writes JSON lines", () => {
    const info = muteConsole("info");
    Logger.make({ sink: Sink.console({ format: "json" }) }).info("a\nb", { n: 1n });
    expect(info.mock.calls[0]![0]).not.toContain("\n");
    expect(JSON.parse(info.mock.calls[0]![0])).toMatchObject({ message: "a\nb", n: "1" });
  });

  it("writes readable text, with errors below the line", () => {
    const error = muteConsole("error");
    const log = Logger.make({ sink: Sink.console({ format: "pretty" }), redact: ["key"] }).child(
      "r2",
    );
    log.error("Upload failed", {
      file: "a.png",
      error: StorageFailed.make({ key: "k", cause: new Error("disk full", { cause: "why" }) }),
    });
    const text = String(error.mock.calls[0]![0]).replace(/\x1b\[\d+m/g, "");
    expect(text).toMatch(
      /^\S+Z \[ERROR\] \[r2\] Upload failed \{"file":"a\.png"\}\n {4}StorageFailed {"key":"\[Redacted\]"}.*\n {8}at /,
    );
    expect(text).toMatch(/\n {4}Caused by: Error: disk full\n {8}at /);
    expect(text).toMatch(/\n {4}Caused by: "why"$/);
  });
});

describe("values", () => {
  it("become plain JSON data", () => {
    class Point {
      x = 1;
      get y(): number {
        throw new Error("ran");
      }
    }
    const cycle: Record<string, unknown> = { a: 1 };
    cycle.self = cycle;
    const shared = { n: 1 };
    for (const [value, expected] of [
      [1n, "1"],
      [Number.NaN, "NaN"],
      [-Infinity, "-Infinity"],
      [Symbol("s"), "Symbol(s)"],
      [null, null],
      [function load() {}, "[Function load]"],
      [() => {}, "[Function anonymous]"],
      [new Date(0), "1970-01-01T00:00:00.000Z"],
      [new Date(Number.NaN), "Invalid Date"],
      [new URL("https://a.ec/x"), "https://a.ec/x"],
      [Temporal.PlainDate.from("2026-02-10"), "2026-02-10"],
      [Temporal.Duration.from({ hours: 2 }), "PT2H"],
      [new Uint8Array(5000), "[Uint8Array: 5000 bytes]"],
      [new Map([["a", 1]]), { a: 1 }],
      [
        new Map<unknown, unknown>([
          [1, "x"],
          ["b", undefined],
        ]),
        [
          [1, "x"],
          ["b", null],
        ],
      ],
      [new Set([1, undefined]), [1, null]],
      [
        [undefined, 2n],
        [null, "2"],
      ],
      [new Point(), { x: 1 }],
      [
        {
          get secret() {
            throw new Error("ran");
          },
        },
        { secret: "[Getter]" },
      ],
      [{ a: undefined, b: 1 }, { b: 1 }],
      [cycle, { a: 1, self: "[Circular]" }],
      [
        [shared, shared],
        [{ n: 1 }, { n: 1 }],
      ],
      [Result.ok(1), { ok: true, value: 1 }],
      [Result.error("no"), { ok: false, error: "no" }],
      [JSON.parse('{"__proto__":{"a":1}}'), JSON.parse('{"__proto__":{"a":1}}')],
    ] as const) {
      expect(written(value)).toStrictEqual(expected);
    }
    expect(written(undefined)).toBeUndefined();
  });

  it("keep what an error carries", () => {
    const system = Object.assign(new Error("open"), { code: "ENOENT", toString: "own" });
    expect(written(system)).toEqual({
      name: "Error",
      message: "open",
      code: "ENOENT",
      toString: "own",
      stack: system.stack,
    });
    expect(written(new AggregateError([system], "all"))).toMatchObject({
      message: "all",
      errors: [{ code: "ENOENT" }],
    });
    const loop = new Error("loop");
    loop.cause = loop;
    expect(written(loop)).toMatchObject({ cause: "[Circular]" });
  });

  it("stop at a depth", () => {
    let deep: unknown = "end";
    for (let i = 0; i < 100_000; i++) deep = { deep };
    expect(JSON.stringify(written(deep))).toContain("[MaxDepth]");
  });

  it("are cut when a field is too large, without touching the other fields", () => {
    const { lines, log } = capture({ redact: ["password"] });
    let shared: unknown = { password: "s3cret" };
    for (let i = 0; i < 30; i++) shared = { a: shared, b: shared }; // 2 ** 30 values when written out
    const error = Object.assign(new Error("e"), { rows: Array(5000).fill(0) });
    const wide = Object.fromEntries(Array.from({ length: 5000 }, (_, i) => [`k${i}`, i]));
    log.info("m", {
      list: Array(5000).fill(0),
      wide,
      map: new Map([[1, 1], ...Array.from({ length: 5000 }, (_, i) => [i, i] as const)]),
      shared,
      error,
      status: 200,
    });
    const [line] = lines as any[];
    expect(line.list).toHaveLength(1000);
    expect(line.list.at(-1)).toBe("[4001 more]");
    expect(line.wide).toMatchObject({ k0: 0, k998: 998, "[Truncated]": "4001 more" });
    expect(line.map.at(-1)).toMatch(/^\[\d+ more\]$/);
    expect(line).toMatchObject({ error: { message: "e", stack: error.stack }, status: 200 });
    expect(JSON.stringify(line).length).toBeLessThan(100_000);
    expect(JSON.stringify(line)).not.toContain("s3cret");
  });
});

describe("redaction", () => {
  const redact = ["password", /token/gi];

  it("masks by key at any depth, wherever a key can be", () => {
    const secrets = {
      PassWord: "s3cret",
      accessToken: { a: "s3cret" },
      refresh_token: ["s3cret"],
      ok: 1,
    };
    const error = Object.assign(new Error("e", { cause: secrets }), secrets);
    for (const value of [
      secrets,
      [secrets],
      new Set([secrets]),
      error,
      StorageFailed.make({ key: "k", cause: secrets }),
      new AggregateError([error]),
      Result.ok(secrets),
      Result.error(error),
      new Map(Object.entries(secrets)),
      new Map<unknown, unknown>([
        [1, secrets],
        ["password", "s3cret"],
        [secrets, 1],
      ]),
      { [Redacted.toLog]: () => secrets },
    ]) {
      const text = JSON.stringify(written(value, { redact }));
      expect(text).toContain("[Redacted]");
      expect(text).not.toContain("s3cret");
    }
    expect(written(secrets, { redact })).toEqual({
      PassWord: "[Redacted]",
      accessToken: "[Redacted]",
      refresh_token: "[Redacted]",
      ok: 1,
    });
  });

  it("masks fields from the settings, the context and with, and leaves the values alone", () => {
    const fields = { password: "s3cret" };
    const { lines, log } = capture({ redact, fields, context: () => ({ token: "s3cret" }) });
    log.with({ myToken: "s3cret" }).info("m");
    expect(lines[0]).toMatchObject({
      password: "[Redacted]",
      token: "[Redacted]",
      myToken: "[Redacted]",
    });
    expect(fields.password).toBe("s3cret");
  });

  it("a string is the whole key, not a part", () => {
    expect(written({ key: 1, monkey: 1 }, { redact: ["KEY"] })).toEqual({
      key: "[Redacted]",
      monkey: 1,
    });
  });

  it("Redacted hides its value everywhere but reveal", () => {
    const secret = Redacted.make("s3cret", { label: "stripe" });
    for (const text of [
      `${secret}`,
      JSON.stringify({ secret }),
      inspect({ secret }),
      JSON.stringify(written({ secret })),
      JSON.stringify({ ...secret }),
    ]) {
      expect(text).not.toContain("s3cret");
    }
    expect(`${secret}`).toBe("[Redacted:stripe]");
    expect(written(secret)).toBe("[Redacted:stripe]");
    expect(String(Redacted.make(1))).toBe("[Redacted]");
    expect(secret.reveal()).toBe("s3cret");
  });

  it("a class chooses what it logs, and shows nothing when that fails", () => {
    class User {
      id = "u1";
      email = "s3cret";
      [Redacted.toLog](): unknown {
        return { id: this.id, key: Redacted.make("s3cret") };
      }
    }
    expect(written([new User()])).toEqual([{ id: "u1", key: "[Redacted]" }]);
    class Broken extends User {
      override [Redacted.toLog](): unknown {
        throw new Error("s3cret");
      }
    }
    expect(written(new Broken())).toBe("[Redacted]");
    class Self extends User {
      override [Redacted.toLog](): unknown {
        return this;
      }
    }
    expect(JSON.stringify(written(new Self()))).not.toContain("s3cret");
  });

  it("recognizes Redacted from another copy of cerojs", async () => {
    vi.resetModules();
    const other = await import("cerojs/logging");
    expect(other.Redacted).not.toBe(Redacted);
    expect(written(other.Redacted.make("s3cret"))).toBe("[Redacted]");
  });

  it("does not call methods of a remote stub", () => {
    const call = vi.fn();
    const stub = new Proxy(
      {},
      { get: (_target, key) => (typeof key === "string" ? call : undefined) },
    );
    written(stub);
    expect(call).not.toHaveBeenCalled();
  });
});

describe("never throws", () => {
  it("reports a sink again when it fails after it worked", async () => {
    const error = muteConsole("error");
    let down = true;
    const log = Logger.make({
      sink: {
        async write() {
          if (down) throw new Error("down");
        },
      },
      waitUntil: () => {
        throw new Error("no request");
      },
    });
    const write = async () => {
      log.info("m");
      await new Promise((resolve) => setTimeout(resolve, 0));
    };
    const outages = () =>
      error.mock.calls.filter(([text]) => String(text).includes("A sink failed")).length;
    await write();
    await write();
    expect(outages()).toBe(1);
    down = false;
    await write();
    down = true;
    await write();
    await write();
    expect(outages()).toBe(2);
    expect(error).toHaveBeenCalledTimes(3); // and waitUntil, once
  });

  it("reports a failing sink once, and still writes to the others", async () => {
    const error = muteConsole("error");
    const lines: LogRecord[] = [];
    const log = Logger.make({
      sink: [
        {
          write() {
            throw new Error("sync");
          },
        },
        {
          async write() {
            throw new Error("async");
          },
        },
        { write: () => Result.error(new Error("result")) },
        { write: () => Result.fromAsync(async () => Result.error(new Error("async result"))) },
        { write: (record) => lines.push(record) },
      ],
    });
    log.info("1");
    log.child("x").info("2");
    await new Promise((resolve) => setTimeout(resolve, 0));
    expect(lines).toHaveLength(2);
    const reports = error.mock.calls.map(([text]) => String(text).match(/Error: (.*)/)![1]);
    expect(reports.sort()).toEqual(["async", "async result", "result", "sync"]);
  });

  it("writes the message without fields when they cannot be read", () => {
    const error = muteConsole("error");
    const { lines, log } = capture();
    log.info("m", {
      password: "s3cret",
      bad: new Proxy(
        {},
        {
          ownKeys() {
            throw new Error("no");
          },
        },
      ),
    });
    log.info("m", {
      get bad() {
        throw new Error("no");
      },
    });
    expect(lines).toEqual(
      [1, 2].map(() => ({ timestamp: expect.any(String), level: "info", message: "m" })),
    );
    expect(error).toHaveBeenCalledOnce();
  });

  it("keeps the other fields when the context fails", () => {
    const error = muteConsole("error");
    const { lines, log } = capture({
      context: () => {
        throw new Error("no");
      },
    });
    log.info("m", { a: 1 });
    expect(lines[0]).toMatchObject({ a: 1 });
    expect(error).toHaveBeenCalledOnce();
  });
});
