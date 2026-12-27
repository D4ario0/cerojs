import { createServer, type IncomingMessage, type ServerResponse } from "node:http";
import type { AddressInfo } from "node:net";
import {
  afterAll,
  afterEach,
  beforeAll,
  describe,
  expect,
  expectTypeOf,
  it,
  vi,
} from "vite-plus/test";
import * as z from "zod";
import { Result, type Schema } from "cerojs";
import type { Json } from "cerojs/encoding";
import {
  Http,
  HttpStatus,
  type AbortError,
  type FetchError,
  type StatusError,
  type TimeoutError,
} from "cerojs/http";
import { expectError, expectOk } from "cerojs/testing";

const User = z.object({ id: z.number() });

let handle: (request: IncomingMessage, response: ServerResponse, body: string) => void;
const server = createServer(async (request, response) => {
  let body = "";
  for await (const chunk of request) body += chunk;
  handle(request, response, body);
});
let url: string;
beforeAll(async () => {
  await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
  url = `http://127.0.0.1:${(server.address() as AddressInfo).port}/path?token=s3cret`;
});
afterAll(() => {
  server.closeAllConnections();
  server.close();
});
afterEach(() => void vi.restoreAllMocks());

/** Answers with each status in turn, and stays on the last. */
function answers(...list: (number | [number, Record<string, string>])[]) {
  let count = 0;
  handle = (_request, response) => {
    const next = list[Math.min(count++, list.length - 1)]!;
    const [status, headers] = Array.isArray(next) ? next : [next, {}];
    response.writeHead(status, headers).end(`{"id":${count}}`);
  };
  return () => count;
}

describe("reading the answer", () => {
  it("gives the native response, or its body in the same line", async () => {
    answers(200);
    const response = await expectOk(Http.get(url));
    expect(response).toBeInstanceOf(Response);
    expect(await response.text()).toBe('{"id":1}');
    expect(await expectOk(Http.get(url).json(User))).toEqual({ id: 2 });
    expect(await expectOk(Http.get(url).text())).toBe('{"id":3}');
    expect(await expectOk(Http.get(new URL(url)).bytes())).toEqual(
      new TextEncoder().encode('{"id":4}'),
    );
  });

  it("works in a chain and with yield*", async () => {
    answers(200);
    const id = Result.gen(async function* () {
      const user = yield* Http.get(url).json(User);
      return user.id;
    });
    expect(await expectOk(id)).toBe(1);
    expect(
      await expectOk(
        Http.get(url)
          .json(User)
          .map((user) => user.id),
      ),
    ).toBe(2);
  });

  it("tells malformed JSON from the wrong shape, and takes an async schema", async () => {
    handle = (_request, response) => response.end("<html>");
    await expectError(Http.get(url).json(User), "JsonError");
    handle = (_request, response) => response.end('{"id":"1"}');
    await expectError(Http.get(url).json(User), "SchemaError");
    await expectOk(Http.get(url).json(z.object({ id: z.string().refine(async () => true) })));
  });

  it("types only the errors that can happen", async () => {
    const send = async () => Response.json({ id: 1 });
    const plain = Http.get(url, { fetch: send });
    const any = Http.get(url, { anyStatus: true, fetch: send });
    type Sent = FetchError | TimeoutError | AbortError;
    expectTypeOf(plain.$inferError).toEqualTypeOf<Sent | StatusError>();
    expectTypeOf(any.$inferError).toEqualTypeOf<Sent>();
    const user = plain.json(User);
    expectTypeOf(user.$inferValue).toEqualTypeOf<{ id: number }>();
    expectTypeOf(user.$inferError).toEqualTypeOf<
      Sent | StatusError | Json.JsonError | Schema.SchemaError
    >();
    await expectOk(user);
    // @ts-expect-error one body or the other
    void (() => Http.post(url, { json: 1, body: "1" }));
  });
});

describe("sending", () => {
  it("sends the method, the headers and the body", async () => {
    const seen: unknown[] = [];
    handle = (request, response, body) => {
      seen.push([
        request.method,
        request.headers["content-type"],
        request.headers.authorization,
        body,
      ]);
      response.end();
    };
    await expectOk(Http.post(url, { json: { a: 1 }, headers: { authorization: "Bearer t" } }));
    await expectOk(
      Http.put(url, { json: null, headers: { "content-type": "application/merge-patch+json" } }),
    );
    await expectOk(Http.patch(url, { body: "<a/>", headers: { "content-type": "text/xml" } }));
    await expectOk(Http.delete(url));
    await expectOk(Http.head(url));
    expect(seen).toEqual([
      ["POST", "application/json", "Bearer t", '{"a":1}'],
      ["PUT", "application/merge-patch+json", undefined, "null"],
      ["PATCH", "text/xml", undefined, "<a/>"],
      ["DELETE", undefined, undefined, ""],
      ["HEAD", undefined, undefined, ""],
    ]);
  });

  it("sends through your own fetch, and leaves braces in a URL alone", async () => {
    const send = vi.fn(async (_url: string | URL, _init: RequestInit) => new Response("ok"));
    await expectOk(Http.get("https://a.ec/{id}?q={x}", { fetch: send, redirect: "manual" }));
    expect(send).toHaveBeenCalledExactlyOnceWith(
      "https://a.ec/{id}?q={x}",
      expect.objectContaining({ method: "GET", redirect: "manual" }),
    );
  });

  it("types the parameters of a fetch written inline", async () => {
    const call = Http.get("https://users/1", {
      fetch: async (url, init) => {
        expectTypeOf(url).toEqualTypeOf<string | URL>();
        expectTypeOf(init).toEqualTypeOf<RequestInit>();
        return new Response(`${init.method} ${url}`);
      },
    });
    expect(await expectOk(call.text())).toBe("GET https://users/1");
  });
});

describe("failures", () => {
  it("a status other than 2xx is a StatusError with the body unread", async () => {
    answers(404);
    const error = await expectError(Http.get(url).json(User), "StatusError");
    expect(error.status).toBe(HttpStatus.NotFound);
    expect(await error.response.json()).toEqual({ id: 1 });
    expect(error.message).toMatch(/^GET 127\.0\.0\.1:\d+ answered 404$/);
    await expectError(
      Http.get("https://a.ec", {
        fetch: async () => new Response(null, { status: 302 }),
        redirect: "manual",
      }),
      "StatusError",
    );
  });

  it("anyStatus reads any answer, such as a SOAP fault in a 500", async () => {
    handle = (_request, response) => response.writeHead(500).end("<Fault/>");
    expect(await expectOk(Http.post(url, { anyStatus: true }).text())).toBe("<Fault/>");
    expect((await expectOk(Http.post(url, { anyStatus: true }))).status).toBe(500);
  });

  it("no answer is a FetchError, also for a URL that is not one, without its secrets", async () => {
    for (const bad of ["http://127.0.0.1:1/?token=s3cret", "not a url s3cret"]) {
      const error = await expectError(Http.get(bad), "FetchError");
      expect(error.cause).toBeInstanceOf(TypeError);
    }
    expect(
      (await expectError(Http.get("http://127.0.0.1:1/?token=s3cret"), "FetchError")).message,
    ).not.toContain("s3cret");
  });

  it("an answer cut off in the middle is a FetchError", async () => {
    handle = (_request, response) => {
      response.writeHead(200, { "content-length": "100" }).write("half");
      setTimeout(() => response.destroy(), 20);
    };
    await expectError(Http.get(url).text(), "FetchError");
  });

  it("the timeout covers the wait for the answer and reading the body", async () => {
    handle = () => {};
    const error = await expectError(Http.get(url, { timeoutMs: 30 }), "TimeoutError");
    expect(error.timeoutMs).toBe(30);
    handle = (_request, response) => void response.writeHead(200).write("half");
    await expectError(Http.get(url, { timeoutMs: 60 }).text(), "TimeoutError");
  });

  it("your own signal is an AbortError, with or without a timeout", async () => {
    handle = () => {};
    for (const timeoutMs of [undefined, 5_000]) {
      const controller = new AbortController();
      setTimeout(() => controller.abort("stop"), 10);
      const error = await expectError(
        Http.get(url, { signal: controller.signal, timeoutMs }),
        "AbortError",
      );
      expect(error.cause).toBe("stop");
    }
  });

  it("fails for a body with no JSON form, without sending anything", async () => {
    const send = vi.fn(fetch);
    await expectError(Http.post(url, { json: 1n, fetch: send }), "FetchError");
    expect(send).not.toHaveBeenCalled();
  });

  it("fails for options that make no sense, without sending anything", async () => {
    const send = vi.fn(fetch);
    const body = new ReadableStream();
    for (const [method, options, words] of [
      ["get", { timeoutMs: 0 }, "timeoutMs"],
      ["get", { timeoutMs: Number.NaN }, "timeoutMs"],
      ["get", { timeoutMs: Infinity }, ""],
      ["get", { retry: { times: 1.5 } }, "whole number"],
      ["get", { retry: { times: -1 } }, "whole number"],
      ["get", { retry: { times: 1, baseMs: -1 } }, "waits"],
      ["post", { retry: { times: 1 } }, "Idempotency-Key"],
      ["patch", { retry: { times: 1 } }, "Idempotency-Key"],
      ["put", { body, retry: { times: 1 } }, "stream"],
      ["get", { headers: { "bad name": "x" } }, ""],
      ["get", { headers: { a: "line\nbreak" } }, ""],
    ] as const) {
      const call = Http[method](url, { ...options, fetch: send } as object);
      const error = await expectError(call, "FetchError");
      expect(error.message).toContain(words);
      await expectError(Http[method](url, { ...options, fetch: send } as object).text());
    }
    expect(send).not.toHaveBeenCalled();
    await expectError(Http.get("not a url"), "FetchError");
  });
});

describe("retry", () => {
  const retry = { times: 2, baseMs: 1 };

  it("tries again on a passing failure, and gives the last answer", async () => {
    const recovered = answers(503, 429, 200);
    expect(await expectOk(Http.get(url, { retry }).json(User))).toEqual({ id: 3 });
    expect(recovered()).toBe(3);
    const down = answers(500);
    expect((await expectError(Http.get(url, { retry }), "StatusError")).status).toBe(500);
    expect(down()).toBe(3);
  });

  it("does not try again on a final answer", async () => {
    for (const status of [200, 400, 404, 409, 501]) {
      const count = answers(status);
      await Http.get(url, { retry });
      expect(count()).toBe(1);
    }
  });

  it("tries again when there is no answer, and sends the same body", async () => {
    const bodies: unknown[] = [];
    const send = async (_url: string | URL, init: RequestInit) => {
      bodies.push(init.body);
      if (bodies.length < 3) throw new TypeError("no network");
      return new Response("ok");
    };
    await expectOk(
      Http.post(url, { json: { a: 1 }, headers: { "Idempotency-Key": "k" }, retry, fetch: send }),
    );
    expect(bodies).toEqual(['{"a":1}', '{"a":1}', '{"a":1}']);
  });

  it("waits a random part of a limit that doubles up to maxMs", async () => {
    vi.spyOn(Math, "random").mockReturnValue(1);
    const waits: unknown[] = [];
    const real = globalThis.setTimeout;
    vi.spyOn(globalThis, "setTimeout").mockImplementation(((run: () => void, ms: number) => {
      waits.push(ms);
      return real(run, 0);
    }) as typeof setTimeout);
    await Http.get("https://a.ec", {
      retry: { times: 4, baseMs: 100, maxMs: 500 },
      fetch: async () => new Response(null, { status: 503 }),
    });
    expect(waits).toEqual([100, 200, 400, 500]);
  });

  it("follows Retry-After, and stops if it asks for longer than maxMs", async () => {
    vi.spyOn(Math, "random").mockReturnValue(0);
    const start = Date.now();
    answers([429, { "retry-after": "1" }], 200);
    await expectOk(Http.get(url, { retry }));
    expect(Date.now() - start).toBeGreaterThanOrEqual(990);
    answers([503, { "retry-after": new Date(Date.now() - 5_000).toUTCString() }], 200);
    await expectOk(Http.get(url, { retry }));
    const count = answers([429, { "retry-after": "60" }], 200);
    expect((await expectError(Http.get(url, { retry }), "StatusError")).status).toBe(429);
    expect(count()).toBe(1);
  });

  it("stops waiting when time runs out or you abort", async () => {
    vi.spyOn(Math, "random").mockReturnValue(1);
    answers(503);
    const slow = { times: 5, baseMs: 10_000 };
    await expectError(Http.get(url, { retry: slow, timeoutMs: 40 }), "TimeoutError");
    const controller = new AbortController();
    setTimeout(() => controller.abort(), 40);
    await expectError(Http.get(url, { retry: slow, signal: controller.signal }), "AbortError");
  });
});
