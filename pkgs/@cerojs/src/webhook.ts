/**
 * Sign the webhooks you send and check the ones you receive, in the format of [Standard
 * Webhooks](https://github.com/standard-webhooks/standard-webhooks).
 *
 * The address of a webhook is public, so anyone who finds it can post "this order was paid". A signature says
 * who sent it, and it is easy to check one badly. Compare it with `===`, and the time that takes helps to
 * guess it. Parse the body first, and it never matches. Forget the date, and someone can send an old one
 * again. `verify` takes care of the three.
 *
 * It is the symmetric scheme (`v1`): HMAC-SHA256 over the id, the time and the body, with a `whsec_` secret
 * both sides know. Signatures of other schemes, such as `v2a`, are ignored.
 *
 * A sender repeats a webhook with the same `id` until you answer with a 2xx, so store the ids you handled:
 * nothing here remembers them.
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
 * What `Webhook.verify` found first, in this order: a header is missing or malformed, the timestamp is too
 * far from now, or no signature was made with your secret for this body.
 */
export type WebhookInvalidReason = "headers" | "timestamp" | "signature";

/** The webhook is not to be trusted. Answer with a 4xx. */
export class WebhookInvalid
  extends /* @__PURE__ */ TaggedError("WebhookInvalid")<{
    reason: WebhookInvalidReason;
    message: string;
  }> {}

/** Base64 with or without `whsec_` in front, as the sender shows it. */
export type Secret = string | Redacted<string>;
/** Several while a secret is being replaced. */
export type Secrets = Secret | readonly Secret[];

/** A webhook that passed every check. */
export interface Verified<Body extends string | Uint8Array> {
  /** The same each time the sender repeats this webhook. */
  readonly id: string;
  /** When this attempt was sent, to the second. */
  readonly timestamp: Date;
  readonly body: Body;
}

/** How strict to be with the time. */
export interface VerifyOptions {
  /** How far the timestamp may be from now, before or after. 300 by default. */
  readonly toleranceSeconds?: number;
}

/** What goes into a signature, besides the body. */
export interface SignOptions {
  /** Identifies the event: use the same one when you send it again. Without dots or spaces. */
  readonly id: string;
  /** With several, the webhook has one signature for each. */
  readonly secret: Secrets;
  /** When this attempt is sent. Now by default. */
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

/** Sign and check webhooks. */
export const Webhook = {
  /** The headers to send with `body`, which must go out exactly as it was signed. Sign again for each attempt. */
  sign,
  /**
   * Check a webhook you received. Pass the body as it arrived: JSON that was parsed and written again has
   * another signature.
   */
  verify,
};
