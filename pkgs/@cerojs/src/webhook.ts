/**
 * Sign the webhooks that you send and check the webhooks that you receive, in the format of [Standard
 * Webhooks](https://github.com/standard-webhooks/standard-webhooks).
 *
 * The URL of a webhook is public, so anyone who finds it can post "this order was paid". A signature proves who
 * sent a webhook, but it is easy to check a signature wrongly:
 *
 * - With `===`, the time of the comparison helps an attacker to guess the signature.
 * - If you parse the body and write it again, the signature no longer matches.
 * - Without a check of the date, an attacker can send an old webhook again.
 *
 * `verify` avoids all three: it compares in constant time, checks the body as you pass it, and checks the
 * timestamp.
 *
 * `Webhook` uses the symmetric scheme (`v1`): HMAC-SHA256 over the id, the timestamp and the body, with a
 * `whsec_` secret that both sides know. `verify` ignores signatures of other schemes, such as `v2a`.
 *
 * A sender repeats a webhook with the same `id` until you answer with a 2xx status. `Webhook` does not remember
 * ids, so store the ids that you handled.
 *
 * @example
 * ```ts
 * import { Webhook } from "cerojs/webhook";
 *
 * const receive = Result.fn("receive")(async function* (request: Request) {
 *   const { id, body } = yield* Webhook.verify(await request.text(), request.headers, env.WEBHOOK_SECRET);
 *   return { id, order: yield* Json.decode(Order, body) };
 * });
 * ```
 * @module
 */

import { check, input, reveal } from "./_internal/crypto.ts";
import { InvalidKey } from "./crypto/errors.ts";
import * as Mac from "./crypto/mac.ts";
import * as Base64 from "./encoding/base64.ts";
import * as Bytes from "./encoding/bytes.ts";
import { encode as utf8 } from "./encoding/utf8.ts";
import type { Redacted } from "./logging/redacted.ts";
import { Result } from "./result.ts";
import { TaggedError } from "./tagged-error.ts";

/**
 * The first problem that `Webhook.verify` found. It checks in this order:
 *
 * - `"headers"`: a header is missing or malformed.
 * - `"timestamp"`: the timestamp is too far from the current time.
 * - `"signature"`: no signature matches your secret and this body.
 */
export type WebhookInvalidReason = "headers" | "timestamp" | "signature";

/** Do not trust the webhook. Answer with a 4xx status. */
export class WebhookInvalid
  extends /* @__PURE__ */ TaggedError("WebhookInvalid")<{
    reason: WebhookInvalidReason;
    message: string;
  }> {}

/** The secret in Base64, with or without the `whsec_` prefix. */
export type Secret = string | Redacted<string>;
/** One secret, or several while you replace a secret. */
export type Secrets = Secret | readonly Secret[];

/** A webhook that passed every check. */
export interface Verified<Body extends string | Uint8Array> {
  /** The id of the webhook. It stays the same each time the sender repeats this webhook. */
  readonly id: string;
  /** When the sender sent this attempt, to the second. */
  readonly timestamp: Date;
  readonly body: Body;
}

/** The options of `Webhook.verify`. */
export interface VerifyOptions {
  /**
   * The maximum difference in seconds between the timestamp and the current time, in the past or the future.
   * 300 by default.
   */
  readonly toleranceSeconds?: number;
}

/** The options of `Webhook.sign`. */
export interface SignOptions {
  /**
   * The id of the event. Use the same id when you send the event again. Visible ASCII characters, without dots
   * or spaces.
   */
  readonly id: string;
  /** With several secrets, the webhook gets one signature for each secret. */
  readonly secret: Secrets;
  /** The time at which you send this attempt. The current time by default. */
  readonly timestamp?: Date;
}

/** The three headers of Standard Webhooks. */
export type SignedHeaders = Record<
  "webhook-id" | "webhook-timestamp" | "webhook-signature",
  string
>;

const refuse = (reason: WebhookInvalidReason, message: string) =>
  WebhookInvalid.make({ reason, message });

/** One `v1,<base64>` per secret. */
const signatures = /* @__PURE__ */ Result.fn("Webhook.signatures")(async function* (
  operation: string,
  id: string,
  seconds: string | number,
  body: string | Uint8Array,
  secrets: Secrets,
) {
  const list = Array.isArray(secrets) ? (secrets as readonly Secret[]) : [secrets as Secret];
  yield* check(list.length > 0, operation, "at least one secret");
  const content = Bytes.concat([utf8(`${id}.${seconds}.`), input(body)]);
  const signed: string[] = [];
  for (const secret of list) {
    // Without a `cause`, which could quote the secret.
    const bytes = Base64.decode(
      reveal(secret)
        .trim()
        .replace(/^whsec_/, ""),
    );
    if (!bytes.ok)
      return yield* InvalidKey.make({ message: "The webhook secret is not whsec_ and Base64" });
    signed.push(`v1,${Base64.encode(yield* Mac.sign(content, yield* Mac.key(bytes.value)))}`);
  }
  return signed;
});

const verify = /* @__PURE__ */ Result.fn("Webhook.verify")(async function* <
  Body extends string | Uint8Array,
>(body: Body, headers: Headers, secrets: Secrets, { toleranceSeconds = 300 }: VerifyOptions = {}) {
  yield* check(
    toleranceSeconds >= 0,
    "Webhook.verify",
    `a tolerance of 0 seconds or more, got ${toleranceSeconds}`,
  );
  const id = headers.get("webhook-id");
  const seconds = headers.get("webhook-timestamp");
  const received = headers.get("webhook-signature");
  if (!id || !seconds || !received) {
    return yield* refuse(
      "headers",
      "The webhook needs the headers webhook-id, webhook-timestamp and webhook-signature",
    );
  }
  if (!/^\d{1,12}$/.test(seconds))
    return yield* refuse("headers", "The webhook-timestamp is not a number of seconds");
  if (Math.abs(Math.floor(Date.now() / 1000) - Number(seconds)) > toleranceSeconds) {
    return yield* refuse(
      "timestamp",
      `The webhook was not sent within ${toleranceSeconds} seconds of now`,
    );
  }

  // The body is hashed once per secret, however many signatures the header lists.
  const expected = (yield* signatures("Webhook.verify", id, seconds, body, secrets)).map(utf8);
  const matches = received
    .split(" ")
    .map(utf8)
    .some((one) => expected.some((other) => Bytes.equalsConstantTime(one, other)));
  if (!matches) return yield* refuse("signature", "No signature of the webhook matches");
  const verified: Verified<Body> = { id, timestamp: new Date(Number(seconds) * 1000), body };
  return verified;
});

const sign = /* @__PURE__ */ Result.fn("Webhook.sign")(async function* (
  body: string | Uint8Array,
  { id, secret, timestamp = new Date() }: SignOptions,
) {
  // A dot would let the same signature stand for another id, time and body.
  yield* check(
    /^[!-\-/-~]+$/.test(id),
    "Webhook.sign",
    "an id of visible ASCII characters without dots",
  );
  const seconds = Math.floor(timestamp.getTime() / 1000);
  yield* check(seconds >= 0, "Webhook.sign", "a valid timestamp after 1970");
  const headers: SignedHeaders = {
    "webhook-id": id,
    "webhook-timestamp": String(seconds),
    "webhook-signature": (yield* signatures("Webhook.sign", id, seconds, body, secret)).join(" "),
  };
  return headers;
});

/** Sign the webhooks that you send with `sign`, and check the webhooks that you receive with `verify`. */
export const Webhook = {
  /**
   * Make the headers to send with `body`. Send `body` exactly as you signed it. Call `sign` again for each
   * attempt.
   *
   * A bad `id` or `timestamp`, or an empty list of secrets, is a `CryptoError`. A secret that is empty or not
   * Base64 is an `InvalidKey`.
   *
   * @example
   * ```ts
   * import { Webhook } from "cerojs/webhook";
   *
   * const headers = yield* Webhook.sign(body, { id: "evt_123", secret: env.WEBHOOK_SECRET });
   * await fetch(url, { method: "POST", headers, body });
   * ```
   */
  sign,
  /**
   * Check a webhook that you received. Pass the body as it arrived: JSON that you parse and write again has a
   * different signature. Pass several secrets while you replace a secret.
   *
   * - `WebhookInvalid`: the webhook failed a check. The field `reason` says which check.
   * - `InvalidKey`: a secret is empty or not Base64.
   * - `CryptoError`: you passed no secret or a bad `toleranceSeconds`.
   *
   * `InvalidKey` and `CryptoError` are errors of your server, so answer them with a 5xx status.
   *
   * `verify` accepts the same webhook again while its timestamp is within the tolerance. Store the `id` to
   * handle each webhook once.
   */
  verify,
};
