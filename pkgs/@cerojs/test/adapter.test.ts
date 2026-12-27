import { AsyncLocalStorage } from "node:async_hooks";
import type { AddressInfo } from "node:net";
import { betterAuth } from "better-auth";
import { drizzle } from "drizzle-orm/sqlite-proxy";
import { sql as drizzleSql } from "drizzle-orm";
import { Cause, Data, Effect, Logger as EffectLogger, References } from "effect";
import { Hono, type Context } from "hono";
import { HTTPException } from "hono/http-exception";
import { routePath } from "hono/route";
import Koa from "koa";
import {
  DummyDriver,
  Kysely,
  SqliteAdapter,
  SqliteIntrospector,
  SqliteQueryCompiler,
} from "kysely";
import { describe, expect, it } from "vite-plus/test";
import { Logger, type Fields, type LogRecord, type Settings } from "cerojs/logging";
import { logger as betterAuthLogger } from "cerojs/logging/adapter/better-auth";
import { logger as drizzleLogger } from "cerojs/logging/adapter/drizzle";
import { logger as effectLogger } from "cerojs/logging/adapter/effect";
import { logger as honoLogger } from "cerojs/logging/adapter/hono";
import { logger as koaLogger } from "cerojs/logging/adapter/koa";
import { logger as kyselyLogger } from "cerojs/logging/adapter/kysely";

function capture(settings: Settings = {}) {
  const lines: LogRecord[] = [];
  return {
    lines,
    log: Logger.make({
      level: "trace",
      sink: { write: (record) => lines.push(record) },
      ...settings,
    }),
  };
}

/** An app with the routes below, that answers one request. */
type App = (
  log: Logger,
  options?: { fields?: (context: any) => Fields },
) => (path: string) => Promise<number>;

const honoApp: App = (log, options) => {
  const app = new Hono();
  app.use(honoLogger(log, options));
  app.get("/ok/:id", (c) => c.text("ok"));
  app.get("/missing", (c) => c.text("no", 404));
  app.get("/denied", () => {
    throw new HTTPException(403, { message: "denied" });
  });
  app.get("/broken", () => {
    throw new Error("broken");
  });
  app.onError((error, c) =>
    error instanceof HTTPException ? error.getResponse() : c.text("oops", 500),
  );
  return async (path) => (await app.request(path)).status;
};

const koaApp: App = (log, options) => {
  const app = new Koa();
  app.silent = true;
  app.use(koaLogger(log, options));
  app.use((ctx) => {
    if (ctx.path.startsWith("/ok")) ctx.body = "ok";
    if (ctx.path === "/denied") ctx.throw(403, "denied");
    if (ctx.path === "/broken") throw new Error("broken");
  });
  return async (path) => {
    const server = app.listen(0);
    try {
      return (await fetch(`http://127.0.0.1:${(server.address() as AddressInfo).port}${path}`))
        .status;
    } finally {
      server.close();
    }
  };
};

describe.each([
  ["honoLogger", honoApp],
  ["koaLogger", koaApp],
])("%s", (_name, app) => {
  it("writes one line per request, with the status the client got", async () => {
    const { lines, log } = capture();
    const request = app(log);
    for (const [path, status, level] of [
      ["/ok/1?token=s3cret", 200, "info"],
      ["/missing", 404, "warn"],
      ["/denied", 403, "warn"],
      ["/broken", 500, "error"],
    ] as const) {
      lines.length = 0;
      expect(await request(path)).toBe(status);
      expect(lines).toEqual([
        {
          timestamp: expect.any(String),
          level,
          message: "request",
          method: "GET",
          path: path.split("?")[0],
          status,
          durationMs: expect.any(Number),
          ...(status === 500 && {
            error: expect.objectContaining({ message: "broken", stack: expect.any(String) }),
          }),
        },
      ]);
    }
  });

  it("adds, replaces and removes fields", async () => {
    const { lines, log } = capture();
    await app(log, { fields: () => ({ path: undefined, status: "own", extra: 1 }) })("/ok/1");
    expect(lines[0]).toMatchObject({ method: "GET", status: "own", extra: 1 });
    expect(lines[0]).not.toHaveProperty("path");
  });

  it("answers the request when the fields callback throws", async () => {
    const { lines, log } = capture();
    expect(
      await app(log, {
        fields: () => {
          throw new Error("mine");
        },
      })("/ok/1"),
    ).toBe(200);
    expect(lines[0]).toMatchObject({ status: 200, fieldsError: { message: "mine" } });
  });
});

it("honoLogger types the context of the app, and can log the route instead of the path", async () => {
  const { lines, log } = capture();
  type Env = { Variables: { code?: string } };
  const app = new Hono<Env>();
  app.use(
    honoLogger(log, {
      fields: (c: Context<Env>) => ({ route: routePath(c, -1), path: undefined, code: c.var.code }),
    }),
  );
  app.get("/invoices/:id", (c) => {
    c.set("code", "E1");
    return c.text("ok");
  });
  await app.request("/invoices/42");
  expect(lines[0]).toMatchObject({ route: "/invoices/:id", code: "E1" });
  expect(JSON.stringify(lines[0])).not.toContain("/42");
});

it("honoLogger logs what next() lets out, as Hono 4 does with what is not an Error", async () => {
  const { lines, log } = capture();
  const context = { req: { method: "GET", path: "/" }, res: { status: 404 }, error: undefined };
  await expect(honoLogger(log)(context, () => Promise.reject("text"))).rejects.toBe("text");
  expect(lines[0]).toMatchObject({ level: "error", status: 500, error: "text" });
});

describe("drizzleLogger", () => {
  const run = async (options?: Parameters<typeof drizzleLogger>[1]) => {
    const { lines, log } = capture();
    const db = drizzle(async () => ({ rows: [] }), { logger: drizzleLogger(log, options) });
    await db.run(drizzleSql`select ${"s3cret"}`);
    return lines;
  };

  it("logs the query without its values, unless asked", async () => {
    expect(await run()).toEqual([
      { timestamp: expect.any(String), level: "debug", message: "query", sql: "select ?" },
    ]);
    expect(await run({ params: true, level: "info" })).toMatchObject([
      { level: "info", params: ["s3cret"] },
    ]);
  });
});

describe("kyselyLogger", () => {
  function run(options: Parameters<typeof kyselyLogger>[1], fail?: Error) {
    const { lines, log } = capture();
    class Driver extends DummyDriver {
      override async acquireConnection() {
        return {
          ...(await super.acquireConnection()),
          executeQuery: async () => {
            if (fail) throw fail;
            return { rows: [] };
          },
        } as any;
      }
    }
    const db = new Kysely<{ user: { email: string } }>({
      dialect: {
        createAdapter: () => new SqliteAdapter(),
        createDriver: () => new Driver(),
        createIntrospector: (db) => new SqliteIntrospector(db),
        createQueryCompiler: () => new SqliteQueryCompiler(),
      },
      log: kyselyLogger(log, options),
    });
    return {
      lines,
      done: db.selectFrom("user").selectAll().where("email", "=", "s3cret").execute(),
    };
  }

  it("logs the query and its time, without its values unless asked", async () => {
    const plain = run({});
    await plain.done;
    expect(plain.lines).toEqual([
      {
        timestamp: expect.any(String),
        level: "debug",
        message: "query",
        durationMs: expect.any(Number),
        sql: 'select * from "user" where "email" = ?',
      },
    ]);
    const full = run({ params: true });
    await full.done;
    expect(full.lines).toMatchObject([{ params: ["s3cret"] }]);
  });

  it("logs a failed query at error", async () => {
    const { lines, done } = run({ level: "trace" }, new Error("no table"));
    await expect(done).rejects.toThrow("no table");
    expect(lines).toMatchObject([
      { level: "error", message: "query failed", error: { message: "no table" } },
    ]);
  });
});

describe("effectLogger", () => {
  async function run(effect: Effect.Effect<unknown, unknown>, settings?: Settings) {
    const { lines, log } = capture(settings);
    const layer = EffectLogger.layer([effectLogger(log, { Logger: EffectLogger, References })]);
    await Effect.runPromiseExit(effect.pipe(Effect.provide(layer)));
    return lines;
  }

  it("keeps the level, the annotations and the spans, and masks", async () => {
    const lines = await run(
      Effect.gen(function* () {
        yield* Effect.log("User action completed");
        yield* Effect.logWarning("Slow operation detected").pipe(
          Effect.annotateLogs({ operation: "data_fetch", token: "s3cret" }),
          Effect.withLogSpan("fetch"),
        );
        yield* Effect.logDebug("dropped by Effect");
        yield* Effect.logDebug("kept").pipe(
          Effect.provideService(References.MinimumLogLevel, "Debug"),
        );
        yield* Effect.logFatal("fatal", { rows: 1 }, "more");
      }),
      { redact: ["token"] },
    );
    const timestamp = expect.any(String);
    expect(lines).toEqual([
      { timestamp, level: "info", message: "User action completed" },
      {
        timestamp,
        level: "warn",
        message: "Slow operation detected",
        operation: "data_fetch",
        token: "[Redacted]",
        spans: { fetch: expect.any(Number) },
      },
      { timestamp, level: "debug", message: "kept" },
      { timestamp, level: "fatal", message: "fatal", args: [{ rows: 1 }, "more"] },
    ]);
  });

  it("logs what a cause failed with", async () => {
    class NotFound extends Data.TaggedError("NotFound")<{ id: number }> {}
    const logCause = Effect.tapCause((cause: Cause.Cause<unknown>) =>
      Effect.logError("Lookup failed", cause),
    );
    expect(await run(Effect.fail(new NotFound({ id: 7 })).pipe(logCause))).toMatchObject([
      {
        level: "error",
        message: "Lookup failed",
        error: { _tag: "NotFound", id: 7, stack: expect.any(String) },
      },
    ]);
    expect(await run(Effect.die(new Error("bug")).pipe(logCause))).toMatchObject([
      { error: { message: "bug" } },
    ]);
    expect(await run(Effect.interrupt.pipe(logCause))).toMatchObject([
      { message: "Lookup failed", interrupted: true },
    ]);
    const two = Cause.combine(Cause.fail(new Error("one")), Cause.fail("two"));
    expect(await run(Effect.logError(two))).toMatchObject([
      { message: "one", error: { message: "one" }, otherErrors: ["two"] },
    ]);
  });

  it("takes an error or anything else as the message", async () => {
    expect(await run(Effect.logError(new Error("raw")))).toMatchObject([
      { message: "raw", error: { message: "raw" } },
    ]);
    expect(await run(Effect.log({ a: 1 }))).toMatchObject([
      { message: "Effect.log", args: [{ a: 1 }] },
    ]);
  });

  it("keeps the context of requests that run at once apart", async () => {
    const request = new AsyncLocalStorage<{ requestId: string }>();
    const { lines, log } = capture({ context: () => request.getStore() });
    const layer = EffectLogger.layer([effectLogger(log, { Logger: EffectLogger, References })]);
    await Promise.all(
      ["a", "b", "c"].map((id) =>
        request.run({ requestId: id }, () =>
          Effect.runPromise(
            Effect.gen(function* () {
              yield* Effect.yieldNow;
              yield* Effect.log(id);
              yield* Effect.sleep(1);
              yield* Effect.all(
                [Effect.log(id), Effect.yieldNow.pipe(Effect.andThen(Effect.log(id)))],
                { concurrency: "unbounded" },
              );
            }).pipe(Effect.provide(layer)),
          ),
        ),
      ),
    );
    expect(lines).toHaveLength(9);
    for (const line of lines) expect(line.requestId).toBe(line.message);
  });
});

describe("betterAuthLogger", () => {
  it("takes what Better Auth logs, at the level of our logger", async () => {
    const { lines, log } = capture({ level: "warn" });
    const auth = betterAuth({
      secret: "x".repeat(40),
      baseURL: "http://localhost:3000",
      emailAndPassword: { enabled: true },
      logger: betterAuthLogger(log.child("auth")),
    });
    const response = await auth.handler(
      new Request("http://localhost:3000/api/auth/sign-in/email", {
        method: "POST",
        headers: { "content-type": "application/json", origin: "http://localhost:3000" },
        body: JSON.stringify({ email: "ada@example.com", password: "password-1" }),
      }),
    );
    expect(response.status).toBe(401);
    expect(lines).toContainEqual(
      expect.objectContaining({ level: "warn", category: ["auth"], message: "User not found" }),
    );
    expect(lines.every((line) => line.level !== "info" && line.level !== "debug")).toBe(true);
  });

  it("puts an error in its field, and masks the rest", () => {
    const { lines, log } = capture({ redact: ["email"] });
    const { log: write } = betterAuthLogger(log);
    write("error", "", new Error("down"), { email: "s3cret", provider: "google" });
    write("info", "plain");
    expect(lines).toMatchObject([
      {
        level: "error",
        message: "Better Auth",
        error: { message: "down" },
        args: [{ email: "[Redacted]", provider: "google" }],
      },
      { level: "info", message: "plain" },
    ]);
    expect(lines[1]).not.toHaveProperty("args");
  });
});
