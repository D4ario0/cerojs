import { encode } from "../encoding/base64.ts";
import type { JsonError } from "../encoding/json.ts";
import { Result, type AsyncResult } from "../result.ts";
import {
  parseAsync,
  type InferInput,
  type InferOutput,
  type SchemaError,
  type StandardSchemaV1,
} from "../schema.ts";
import {
  InvalidInput,
  InvalidParam,
  type AbortError,
  type FetchError,
  type StatusError,
  type TimeoutError,
} from "./errors.ts";
import { call, canArriveTwice, notSent, type HttpOptions } from "./http.ts";

/** The `authorization` header. A `token` function runs before each try, so it can refresh the token. */
export type Auth =
  | { readonly type: "bearer"; readonly token: string | (() => string | Promise<string>) }
  | { readonly type: "basic"; readonly username: string; readonly password: string };

type Value = string | number | boolean;

/** A list repeats the key. `undefined` and `null` leave it out. */
export type Query = Readonly<Record<string, Value | readonly Value[] | null | undefined>>;

/** What a client, a route and a call can each set. */
export type ClientOptions = Omit<HttpOptions, "body" | "json" | "anyStatus"> & {
  /** Sets `authorization`, unless `headers` has it. */
  readonly auth?: Auth;
  /** Added to the URL. */
  readonly query?: Query;
};

type Method = "GET" | "HEAD" | "POST" | "PUT" | "PATCH" | "DELETE";
type Bodyless = "GET" | "HEAD";

/** Reads the answer, whatever its status. */
type Reader = (response: Response) => Result<any, any> | Promise<Result<any, any>>;

type RouteOptions<M extends Method> = ClientOptions & {
  /** The schema of the `json` you send, from Valibot, Zod, ArkType or any other Standard Schema. It is checked
   * before sending, and gives `json` its type. */
  readonly input?: M extends Bodyless ? undefined : StandardSchemaV1;
  /**
   * The schema of the JSON that comes back, of the same libraries, or a function that reads the answer. The function gets every status, also
   * a 500. Without `output` the call gives the `Response`.
   */
  readonly output?: StandardSchemaV1 | Reader;
};

/** One endpoint. Create it with `HttpClient.get`, `HttpClient.post` and the others. */
export type Route<M extends Method = Method, P extends string = string> = {
  readonly method: M;
  readonly path: P;
} & RouteOptions<any>;

type Params<P extends string> = P extends `${string}{${infer Name}}${infer Rest}`
  ? Name | Params<Rest>
  : never;

type Body<R extends Route> = R extends { readonly input: infer S extends StandardSchemaV1 }
  ? { readonly json: InferInput<S> }
  : R["method"] extends Bodyless
    ? {}
    : | { readonly body?: BodyInit | null; readonly json?: undefined }
      | { readonly json: unknown; readonly body?: undefined };

/** What a call takes: `params` for each `{name}` in the path, `json` or `body`, and any option of the client. */
export type CallOptions<R extends Route> = ClientOptions &
  Body<R> &
  ([Params<R["path"]>] extends [never]
    ? {}
    : { readonly params: Readonly<Record<Params<R["path"]>, string | number>> });

type CallValue<R extends Route> = R extends { readonly output: infer S extends StandardSchemaV1 }
  ? InferOutput<S>
  : R extends { readonly output: (response: Response) => infer O }
    ? Result.InferValue<Awaited<O>>
    : Response;

type CallError<R extends Route> =
  | FetchError
  | TimeoutError
  | AbortError
  | ([Params<R["path"]>] extends [never] ? never : InvalidParam)
  | (R extends { readonly input: StandardSchemaV1 } ? InvalidInput : never)
  | (R extends { readonly output: StandardSchemaV1 }
      ? StatusError | JsonError | SchemaError
      : R extends { readonly output: (response: Response) => infer O }
        ? Result.InferError<Awaited<O>>
        : StatusError);

/** One function for each route. */
export type HttpClient<Routes extends Record<string, Route>> = {
  readonly [K in keyof Routes]: (
    ...args: {} extends CallOptions<Routes[K]>
      ? [options?: CallOptions<Routes[K]>]
      : [options: CallOptions<Routes[K]>]
  ) => AsyncResult<CallValue<Routes[K]>, CallError<Routes[K]>>;
};

// Two signatures, not a default for O: with a default, the parameters of an inline `output` have no types.
interface Verb<M extends Method> {
  <const P extends `/${string}`>(path: P): { readonly method: M; readonly path: P };
  <const P extends `/${string}`, const O extends RouteOptions<M>>(
    path: P,
    options: O,
  ): NoInfer<O> & { readonly method: M; readonly path: P };
}

const verb = <M extends Method>(method: M): Verb<M> =>
  ((path: string, options?: RouteOptions<M>) => ({ ...options, method, path })) as Verb<M>;

type AnyCall = ClientOptions & {
  readonly params?: Readonly<Record<string, string | number>>;
  readonly json?: unknown;
  readonly body?: BodyInit | null;
};

function make<const Routes extends Record<string, Route>>(
  baseUrl: string | URL,
  { routes, ...defaults }: ClientOptions & { readonly routes: Routes },
): HttpClient<Routes> {
  const base = String(baseUrl);
  const root = base.replace(/\/+$/, "");
  return Object.fromEntries(
    Object.entries<Route>(routes).map(([name, route]) => [
      name,
      (options: AnyCall = {}) => Result.fromAsync(() => send(root, defaults, route, options)),
    ]),
  ) as object as HttpClient<Routes>;
}

async function send(
  root: string,
  defaults: ClientOptions,
  { method, path, input, output, ...own }: Route,
  { params = {}, json, body, ...options }: AnyCall,
): Promise<Result<unknown, unknown>> {
  // Not in `make`, which runs at module scope and has no `Result` to give.
  if (/[?#]/.test(root))
    return Result.error(
      notSent(method, root, new TypeError("the base URL cannot have a query or a fragment")),
    );
  const filled = fill(path, params);
  if (!filled.ok) return filled;
  if (input) {
    const checked = await parseAsync(input as StandardSchemaV1, json);
    if (!checked.ok) {
      const { issues, message } = checked.error;
      return InvalidInput.fail({ issues, message });
    }
    json = checked.value;
  }

  const layers: ClientOptions[] = [defaults, own, options];
  const { auth, query: _joined, ...merged }: ClientOptions = Object.assign({}, ...layers);
  const joined = Result.try(
    () => {
      const headers = new Headers();
      for (const layer of layers)
        new Headers(layer.headers).forEach((value, name) => headers.set(name, value));
      return headers;
    },
    (cause: unknown) => notSent(method, root, cause),
  );
  if (!joined.ok) return joined;
  const headers = joined.value;
  const signals = layers.map(({ signal }) => signal).filter((signal) => signal != null);

  // A retry for the whole client is for the calls that can have one. Asking for it on a POST is explicit.
  const inherited = !("retry" in own) && !("retry" in options);
  const once = canArriveTwice(method, headers) || body instanceof ReadableStream;
  const retry = inherited && once ? undefined : merged.retry;

  const request = {
    ...merged,
    headers,
    retry,
    signal: signals.length > 1 ? AbortSignal.any(signals) : signals[0],
    fetch: auth && !headers.has("authorization") ? authorized(auth, merged.fetch) : merged.fetch,
    ...(json === undefined ? { body } : { json }),
  } as HttpOptions;
  const url = withQuery(root + filled.value, Object.assign({}, ...layers.map((l) => l.query)));

  if (typeof output === "function" && !("~standard" in output))
    return call(method, url, { ...request, anyStatus: true }).flatMap(output);
  const answer = call(method, url, request);
  return output ? answer.json(output as StandardSchemaV1) : answer;
}

/** Inside `fetch`, so that each try asks for the token again. */
const authorized =
  (auth: Auth, send: HttpOptions["fetch"]): HttpOptions["fetch"] =>
  async (url, init) => {
    const headers = new Headers(init.headers);
    if (auth.type === "basic")
      headers.set("authorization", `Basic ${encode(`${auth.username}:${auth.password}`)}`);
    else {
      const token = typeof auth.token === "function" ? await auth.token() : auth.token;
      headers.set("authorization", `Bearer ${token}`);
    }
    const sent = { ...init, headers };
    return send ? send(url, sent) : fetch(url, sent);
  };

/** Put the params in the path. A value cannot add a segment, or go up one with `..`. */
function fill(
  path: string,
  params: Readonly<Record<string, string | number>>,
): Result<string, InvalidParam> {
  let invalid: string | undefined;
  const filled = path.replace(/\{([^{}]+)\}/g, (_match, name: string) => {
    const text = Object.hasOwn(params, name) ? String(params[name] ?? "") : "";
    // The last one is half of a surrogate pair, which has no UTF-8.
    if (text === "" || text === "." || text === ".." || /\p{Surrogate}/u.test(text)) {
      invalid ??= name;
      return "";
    }
    return encodeURIComponent(text);
  });
  return invalid === undefined
    ? Result.ok(filled)
    : InvalidParam.fail({
        param: invalid,
        message: `The param "${invalid}" is empty or cannot be in a path`,
      });
}

function withQuery(url: string, query: Query): string {
  const search = new URLSearchParams();
  for (const [name, value] of Object.entries(query))
    for (const each of Array.isArray(value) ? value : [value])
      if (each != null) search.append(name, String(each));
  const text = search.toString();
  return text ? `${url}${url.includes("?") ? "&" : "?"}${text}` : url;
}

/**
 * Call an API as if it were an object with functions. Name each endpoint once, with its path and its
 * schemas, and call it by that name.
 *
 * Options go from the client to the route to the call, and the last one wins. `headers` and `query` are
 * joined by name, and any `signal` stops the call. `retry: undefined` turns off the retry of the client,
 * which already skips a `post` or `patch` without an `Idempotency-Key`, and a body that is a stream.
 *
 * @example
 * ```ts
 * import { HttpClient } from "cerojs/http";
 * import * as v from "valibot";
 *
 * const User = v.object({ id: v.number(), name: v.string() });
 * const NewUser = v.object({ name: v.pipe(v.string(), v.minLength(1)) });
 *
 * const api = HttpClient.make("https://api.example.com/v1", {
 *   auth: { type: "bearer", token: () => getToken() },
 *   timeoutMs: 5_000,
 *   retry: { times: 3 },
 *   routes: {
 *     getUser: HttpClient.get("/users/{id}", { output: User }),
 *     createUser: HttpClient.post("/users", { input: NewUser, output: User }),
 *     removeUser: HttpClient.delete("/users/{id}"),
 *   },
 * });
 *
 * const user = await api.getUser({ params: { id: 1 } }); // Result<User, ...>
 * const created = await api.createUser({ json: { name: "Ada" } });
 * ```
 *
 * @example Stop one call, or all those of a client
 * ```ts
 * const all = new AbortController();
 * const api = HttpClient.make(url, { signal: all.signal, routes });
 *
 * const one = new AbortController();
 * const user = api.getUser({ params: { id: 1 }, signal: one.signal });
 * one.abort(); // AbortError in `user`
 * all.abort(); // and in every other call, also the later ones
 * ```
 */
export const HttpClient = {
  /**
   * Create a client. It sends nothing until you call a route, so it can be at module scope.
   *
   * @param baseUrl - The path of each route is added to it, so `/v1` stays. With a query or a fragment, every call
   *   is a `FetchError`.
   */
  make,
  /** A `GET` route. */
  get: /* @__PURE__ */ verb("GET"),
  /** A `HEAD` route. */
  head: /* @__PURE__ */ verb("HEAD"),
  /** A `POST` route. */
  post: /* @__PURE__ */ verb("POST"),
  /** A `PUT` route. */
  put: /* @__PURE__ */ verb("PUT"),
  /** A `PATCH` route. */
  patch: /* @__PURE__ */ verb("PATCH"),
  /** A `DELETE` route. */
  delete: /* @__PURE__ */ verb("DELETE"),
};
