/**
 * `fetch` with errors as values, a timeout, retries, and a way to read the response in the same line.
 *
 * Plain `fetch` has three surprises that most projects find in production:
 *
 * - A server that does not respond keeps you waiting.
 * - A 404 or a 500 is a success, so your JSON parser receives the error page.
 * - A retry that you add can resend a payment that already arrived, and the customer pays twice.
 *
 * | | `fetch` | `Http` |
 * | --- | --- | --- |
 * | The server does not respond | Waits | With `timeoutMs`: `TimeoutError`. The limit also covers retries and the body |
 * | The server answers 404 or 500 | A success | `StatusError`, with the `response` unread |
 * | The server answers 429 or 503 | You write the retry | With `retry`: waits for `Retry-After`, or a random, growing time |
 * | You retry a `post` | Can arrive twice | Needs an `Idempotency-Key`. Without it: `FetchError`, and nothing is sent |
 * | The body has the wrong shape | `any` | With `json(schema)`: `JsonError` or `SchemaError` |
 *
 * The other options are those of `fetch`. If you do not call `json`, `text` or `bytes`, you get the native
 * `Response`.
 *
 * `Http` is for requests that you send. To read a request that you receive, use the platform and `cerojs/encoding`:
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
 * @example Retry a payment without charging twice. After a timeout you do not know if the payment arrived, so tell the user that
 * ```ts
 * import { Http } from "cerojs/http";
 * import * as v from "valibot";
 *
 * const Receipt = v.object({ id: v.string() });
 *
 * const receipt = await Http.post("https://api.example.com/payments", {
 *   json: payment,
 *   headers: { "idempotency-key": payment.id }, // the same in each try, so the server recognizes a repeat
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
 * @example Read the reason of an error. The body of a StatusError is still unread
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
