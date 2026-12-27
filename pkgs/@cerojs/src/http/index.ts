/**
 * `fetch` with errors as values, a timeout and retries, and a way to read the answer in the same line.
 *
 * On its own, `fetch` has three surprises, and most projects meet them in production. A server that does not
 * answer keeps you waiting. A 404 or a 500 is a success, so its error page goes on to your JSON parser. And
 * once you add a retry, a payment that did arrive is sent again, and the customer pays twice.
 *
 * | | `fetch` | `Http` |
 * | --- | --- | --- |
 * | The server does not answer | Waits | `TimeoutError` after `timeoutMs`, which also covers the retries and the body |
 * | It answers 404 or 500 | A success | `StatusError`, with the `response` unread |
 * | It answers 429 or 503 | Up to you | Tries again when `Retry-After` says, or after a random wait that grows |
 * | You retry a `post` | Can arrive twice | Needs an `Idempotency-Key`, or it is a `FetchError` and nothing is sent |
 * | The body is not what you expected | `any` | `JsonError` or `SchemaError` |
 *
 * The rest is what you know: the options are those of `fetch`, and without `json`, `text` or `bytes` you get the
 * native `Response`.
 *
 * It is for requests you send. To read one you receive, use what you have:
 * `Json.decode(Order, await request.text())`.
 *
 * @example
 * ```ts
 * import { Http } from "cerojs/http";
 * import * as v from "valibot";
 *
 * const User = v.object({ id: v.number(), name: v.string() });
 *
 * const user = await Http.get("https://api.example.com/users/1", {
 *   timeoutMs: 5_000,
 *   retry: { times: 3 },
 * }).json(User);
 *
 * user.match({
 *   Ok: user => user.name,
 *   StatusError: e => `Answered ${e.status}`,
 *   Unknown: e => "No usable answer",
 * });
 * ```
 *
 * @example Retry a payment without charging twice. After a timeout you do not know if it arrived, so say that
 * ```ts
 * import { Http } from "cerojs/http";
 * import * as v from "valibot";
 *
 * const Receipt = v.object({ id: v.string() });
 *
 * const receipt = await Http.post("https://api.example.com/payments", {
 *   json: payment,
 *   headers: { "idempotency-key": payment.id }, // the same in each try, so the server knows it
 *   timeoutMs: 10_000,
 *   retry: { times: 3 },
 * }).json(Receipt);
 *
 * receipt.match({
 *   Ok: receipt => `Paid, ${receipt.id}`,
 *   StatusError: e => (e.status === 402 ? "Your card was declined" : "Try again later"),
 *   Unknown: () => "We are checking your payment",
 * });
 * ```
 *
 * @example Read what an error says. The body of a StatusError is still there
 * ```ts
 * const created = await Http.post(url, { json: order });
 * if (!created.ok && created.error._tag === "StatusError") {
 *   const reason = await created.error.response.text();
 * }
 * ```
 *
 * @example Call another Worker through its service binding
 * ```ts
 * import { Http } from "cerojs/http";
 * import * as v from "valibot";
 *
 * const User = v.object({ id: v.number(), name: v.string() });
 *
 * const user = await Http.get("https://users/1", {
 *   fetch: (url, init) => env.USERS.fetch(url, init),
 * }).json(User);
 * ```
 *
 * @example Name the endpoints of an API once, and call them as functions
 * ```ts
 * import { HttpClient } from "cerojs/http";
 * import * as v from "valibot";
 *
 * const User = v.object({ id: v.number(), name: v.string() });
 * const NewUser = v.object({ name: v.pipe(v.string(), v.minLength(1)) });
 *
 * const api = HttpClient.make("https://api.example.com", {
 *   timeoutMs: 5_000,
 *   routes: {
 *     getUser: HttpClient.get("/users/{id}", { output: User }),
 *     createUser: HttpClient.post("/users", { input: NewUser, output: User }),
 *   },
 * });
 *
 * const user = await api.getUser({ params: { id: 1 } });
 * ```
 * @module
 */

export { Http, type HttpCall, type HttpOptions, type Retry } from "./http.ts";
export {
  HttpClient,
  type Auth,
  type CallOptions,
  type ClientOptions,
  type Query,
  type Route,
} from "./client.ts";
export {
  AbortError,
  FetchError,
  InvalidInput,
  InvalidParam,
  StatusError,
  TimeoutError,
} from "./errors.ts";
export { HttpStatus } from "./status.ts";
