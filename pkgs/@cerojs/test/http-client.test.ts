import { describe, expect, expectTypeOf, it, vi } from "vite-plus/test";
import * as v from "valibot";
import * as z from "zod";
import { Result, type Schema } from "cerojs";
import type { Json } from "cerojs/encoding";
import {
  HttpClient,
  type AbortError,
  type FetchError,
  type InvalidInput,
  type InvalidParam,
  type StatusError,
  type TimeoutError,
} from "cerojs/http";
import { expectError, expectOk } from "cerojs/testing";

const User = z.object({ id: z.number() });
const base = "https://a.ec/v1/";

/** A `fetch` that answers with each response in turn, and stays on the last. */
function server(...answers: (() => Response)[]) {
  const sent: { url: string; init: RequestInit; headers: Headers }[] = [];
  const fetch = async (url: string | URL, init: RequestInit) => {
    sent.push({ url: String(url), init, headers: new Headers(init.headers) });
    const answer = answers[Math.min(sent.length, answers.length) - 1];
    return answer ? answer() : Response.json({ id: 1 });
  };
  return { sent, fetch };
}
const down = () => new Response(null, { status: 503 });

describe("HttpClient", () => {
  it("calls a route by its name, with its params, query and body", async () => {
    const { sent, fetch } = server();
    const api = HttpClient.make(base, {
      fetch,
      query: { lang: "es", page: 1 },
      routes: {
        get: HttpClient.get("/users/{id}/posts/{post}", { output: User }),
        create: HttpClient.post("/users?draft=1", {
          input: z.object({ name: z.string().trim() }),
          output: User,
        }),
        upload: HttpClient.put("/file"),
      },
    });
    const got = api.get({
      params: { id: "a/b?#", post: 2 },
      query: { page: 2, tag: ["x", "y"], no: undefined },
    });
    expect(await expectOk(got)).toEqual({ id: 1 });
    await expectOk(api.create({ json: { name: " Ada " } }));
    const response = await expectOk(api.upload({ body: "text" }));
    expect(response).toBeInstanceOf(Response);
    expect(sent.map(({ url, init }) => [init.method, url, init.body])).toEqual([
      ["GET", `${base}users/a%2Fb%3F%23/posts/2?lang=es&page=2&tag=x&tag=y`, undefined],
      ["POST", `${base}users?draft=1&lang=es&page=1`, '{"name":"Ada"}'],
      ["PUT", `${base}file?lang=es&page=1`, "text"],
    ]);
    expect(sent[1]!.headers.get("content-type")).toBe("application/json");
  });

  it("types what each route takes, gives and fails with", () => {
    const api = HttpClient.make(base, {
      retry: { times: 1 },
      routes: {
        get: HttpClient.get("/users/{id}", { output: User }),
        create: HttpClient.post("/users", { input: User, retry: undefined }),
        ping: HttpClient.head("/"),
        read: HttpClient.get("/text", {
          output: (response) => {
            expectTypeOf(response).toEqualTypeOf<Response>();
            return response.ok ? Result.ok(1) : Result.error("bad" as const);
          },
        }),
      },
    });
    type Sent = FetchError | TimeoutError | AbortError;
    type Of<K extends keyof typeof api> = ReturnType<(typeof api)[K]>;
    expectTypeOf<Result.InferValue<Of<"get">>>().toEqualTypeOf<{ id: number }>();
    expectTypeOf<Result.InferError<Of<"get">>>().toEqualTypeOf<
      Sent | InvalidParam | StatusError | Json.JsonError | Schema.SchemaError
    >();
    expectTypeOf<Result.InferValue<Of<"create">>>().toEqualTypeOf<Response>();
    expectTypeOf<Result.InferError<Of<"create">>>().toEqualTypeOf<
      Sent | InvalidInput | StatusError
    >();
    expectTypeOf<Result.InferError<Of<"ping">>>().toEqualTypeOf<Sent | StatusError>();
    expectTypeOf<Result.InferValue<Of<"read">>>().toEqualTypeOf<number>();
    expectTypeOf<Result.InferError<Of<"read">>>().toEqualTypeOf<Sent | "bad">();
    void (() => {
      // @ts-expect-error the params are missing
      void api.get();
      // @ts-expect-error a param with another name
      void api.get({ params: { ide: 1 } });
      // @ts-expect-error not what the input takes
      void api.create({ json: { id: "1" } });
      // @ts-expect-error a GET has no body
      void api.get({ params: { id: 1 }, json: 1 });
      // @ts-expect-error a GET has no input
      HttpClient.get("/", { input: User });
      // @ts-expect-error a path starts with a slash
      HttpClient.get("users");
    });
  });

  it("takes Valibot schemas", async () => {
    const User = v.object({ id: v.number(), name: v.string() });
    const NewUser = v.object({ name: v.pipe(v.string(), v.minLength(1)) });
    const { fetch } = server(() => Response.json({ id: 1, name: "Ada" }));
    const api = HttpClient.make(base, {
      fetch,
      routes: { createUser: HttpClient.post("/users", { input: NewUser, output: User }) },
    });
    const created = await expectOk(api.createUser({ json: { name: "Ada" } }));
    expectTypeOf(created).toEqualTypeOf<{ id: number; name: string }>();
    expect(created).toEqual({ id: 1, name: "Ada" });
    await expectError(api.createUser({ json: { name: "" } }), "InvalidInput");
  });

  it("refuses bad params and input without sending", async () => {
    const { sent, fetch } = server();
    const api = HttpClient.make(base, {
      fetch,
      routes: {
        get: HttpClient.get("/users/{id}"),
        create: HttpClient.post("/users", { input: User }),
      },
    });
    for (const id of ["", ".", "..", "\ud800"]) {
      const error = await expectError(api.get({ params: { id } }), "InvalidParam");
      expect(error.param).toBe("id");
    }
    const error = await expectError(api.create({ json: { id: "x" as never } }), "InvalidInput");
    expect(error.issues).toHaveLength(1);
    expect(sent).toEqual([]);
  });

  it("a bad answer is a StatusError, a JsonError or a SchemaError", async () => {
    const { fetch } = server(
      () => new Response(null, { status: 404 }),
      () => new Response("<html>"),
      () => Response.json({ id: "x" }),
    );
    const api = HttpClient.make(base, {
      fetch,
      routes: { get: HttpClient.get("/", { output: User }) },
    });
    await expectError(api.get(), "StatusError");
    await expectError(api.get(), "JsonError");
    await expectError(api.get(), "SchemaError");
  });

  it("an output function reads any status", async () => {
    const { fetch } = server(() => new Response("<Fault/>", { status: 500 }));
    const api = HttpClient.make(base, {
      fetch,
      routes: {
        soap: HttpClient.post("/", {
          output: async (response) => Result.ok([response.status, await response.text()]),
        }),
      },
    });
    expect(await expectOk(api.soap())).toEqual([500, "<Fault/>"]);
  });

  it("the call wins over the route, and the route over the client", async () => {
    const { sent, fetch } = server();
    const api = HttpClient.make(base, {
      fetch,
      headers: { a: "client", b: "client", c: "client" },
      redirect: "error",
      routes: { get: HttpClient.get("/", { headers: { B: "route", C: "route" } }) },
    });
    await expectOk(api.get({ headers: { c: "call" }, redirect: "manual" }));
    expect(Object.fromEntries(sent[0]!.headers)).toEqual({ a: "client", b: "route", c: "call" });
    expect(sent[0]!.init.redirect).toBe("manual");
  });

  it("asks for the token on each try, and leaves your own header", async () => {
    const { sent, fetch } = server(down);
    let count = 0;
    const api = HttpClient.make(base, {
      fetch,
      auth: { type: "bearer", token: async () => `t${++count}` },
      retry: { times: 1, baseMs: 0 },
      routes: { get: HttpClient.get("/") },
    });
    await expectError(api.get(), "StatusError");
    await api.get({ headers: { authorization: "mine" }, retry: undefined });
    await api.get({ auth: { type: "basic", username: "ñ", password: "p" }, retry: undefined });
    expect(sent.map(({ headers }) => headers.get("authorization"))).toEqual([
      "Bearer t1",
      "Bearer t2",
      "mine",
      "Basic w7E6cA==",
    ]);
  });

  it("the retry of the client skips what can arrive twice, and asking for it there fails", async () => {
    const { sent, fetch } = server(down);
    const retry = { times: 1, baseMs: 0 };
    const api = HttpClient.make(base, {
      fetch,
      retry,
      routes: { put: HttpClient.put("/"), post: HttpClient.post("/") },
    });
    const tries = async (call: () => PromiseLike<unknown>) => {
      const before = sent.length;
      await call();
      return sent.length - before;
    };
    expect(await tries(() => api.put())).toBe(2);
    expect(await tries(() => api.put({ body: new ReadableStream() }))).toBe(1);
    expect(await tries(() => api.post())).toBe(1);
    expect(await tries(() => api.post({ headers: { "idempotency-key": "k" } }))).toBe(2);
    expect(await tries(() => expectError(api.post({ retry }), "FetchError"))).toBe(0);
  });

  it("the signal of the client and of the call both stop it", async () => {
    const client = new AbortController();
    const own = new AbortController();
    const fetch = vi.fn(
      (_url: string | URL, { signal }: RequestInit) =>
        new Promise<Response>((_resolve, reject) => {
          if (signal!.aborted) reject(signal!.reason);
          signal!.addEventListener("abort", () => reject(signal!.reason));
        }),
    );
    const api = HttpClient.make(base, {
      fetch,
      signal: client.signal,
      routes: { get: HttpClient.get("/") },
    });
    const first = api.get({ signal: own.signal });
    own.abort("own");
    expect((await expectError(first, "AbortError")).cause).toBe("own");
    const second = api.get({ signal: new AbortController().signal });
    client.abort("client");
    expect((await expectError(second, "AbortError")).cause).toBe("client");
  });

  it("fails in the call for a base URL with a query, and for a bad header", async () => {
    const { sent, fetch } = server(() => new Response("{}"));
    const routes = { get: HttpClient.get("/") };
    for (const url of ["https://a.ec?x=1", "https://a.ec/#x"])
      await expectError(HttpClient.make(url, { fetch, routes }).get(), "FetchError");
    const api = HttpClient.make(base, { fetch, headers: { "bad name": "x" }, routes });
    await expectError(api.get(), "FetchError");
    expect(sent).toEqual([]);
  });
});

it("times out while a token function hangs", async () => {
  const api = HttpClient.make(base, {
    auth: { type: "bearer", token: () => new Promise<string>(() => {}) },
    timeoutMs: 20,
    routes: { get: HttpClient.get("/users") },
  });
  await expectError(api.get(), "TimeoutError");
});
