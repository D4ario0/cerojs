/**
 * Check a URL from another person before your server calls it.
 *
 * A webhook form lets a user choose which URL your server calls. A user can enter `http://169.254.169.254`, where
 * many clouds serve the credentials of the machine, and your server reads them. `parsePublic` accepts only an
 * `https` URL with a public domain name, and reports which rule failed. It checks only the text of the URL.
 *
 * For other URL work, use the native `URL`.
 *
 * @example
 * ```ts
 * import { Url } from "cerojs/net";
 *
 * Url.parsePublic("https://example.com/hook"); // Ok(URL)
 * Url.parsePublic("https://169.254.169.254/latest"); // NotPublicUrl, with reason "ip"
 * ```
 * @module
 */

import { Result } from "../result.ts";
import { TaggedError } from "../tagged-error.ts";
import { parse as parseHost } from "./host.ts";

/** The text is not a complete URL, or the host of the URL is not a valid domain name. */
export class UrlError extends /* @__PURE__ */ TaggedError("UrlError")<{ message: string }> {}

/**
 * The first rule that {@link parsePublic} found broken. It checks in this order:
 *
 * | Reason | The URL |
 * | --- | --- |
 * | `"scheme"` | does not use `https` |
 * | `"credentials"` | has a user or password |
 * | `"port"` | has a port other than 443 |
 * | `"ip"` | has an IP address as host |
 * | `"internal-name"` | has a one-label name, or a local or reserved suffix such as `.local` or `.test` |
 */
export type NotPublicReason = "scheme" | "credentials" | "port" | "ip" | "internal-name";

/** The URL is valid, but your server must not call it for another person. */
export class NotPublicUrl
  extends /* @__PURE__ */ TaggedError("NotPublicUrl")<{
    reason: NotPublicReason;
    message: string;
  }> {}

const MESSAGES: Record<NotPublicReason, string> = {
  scheme: "The URL must start with https://",
  credentials: "The URL must not have a user or password",
  port: "The URL must not have a port",
  ip: "The URL must have a domain name, not an IP address",
  "internal-name": "The URL must have a public domain name",
};

// Names that work only inside a network, and names reserved so that they never exist.
const INTERNAL =
  /(^|\.)(localhost|localdomain|local|internal|intranet|private|lan|home|home\.arpa|corp|test|example|invalid|onion)$/;

const refuse = (reason: NotPublicReason) =>
  NotPublicUrl.fail({ reason, message: MESSAGES[reason] });

/**
 * Parse a URL that your server will call, such as a webhook. The URL needs `https`, port 443, a public domain
 * name and no user or password. The function removes the `#fragment`.
 *
 * It checks only the text, so a public name can still resolve to a private address. A redirect can also lead to
 * any address, so send with `redirect: "manual"`.
 *
 * Text that is not a URL is a `UrlError`. A URL that breaks a rule is a `NotPublicUrl`, and its `reason` names the
 * rule.
 *
 * ```ts
 * const hook = Url.parsePublic(form.url);
 * if (hook.ok) await Http.post(hook.value, { json: event, redirect: "manual", timeoutMs: 5_000 });
 * ```
 */
export function parsePublic(text: string): Result<URL, UrlError | NotPublicUrl> {
  const url = URL.parse(text);
  if (!url) return UrlError.fail({ message: "Not a complete URL" });
  if (url.protocol !== "https:") return refuse("scheme");
  if (url.username || url.password) return refuse("credentials");
  if (url.port) return refuse("port");

  // `URL` already wrote 2130706433 and 0x7f.1 as 127.0.0.1.
  const host = parseHost(url.hostname);
  if (!host.ok) return UrlError.fail({ message: "The host of the URL is not a valid domain name" });
  if (host.value.kind === "ip") return refuse("ip");
  const name = host.value.name.replace(/\.$/, ""); // `localhost.` is the same name
  if (!name.includes(".") || INTERNAL.test(name)) return refuse("internal-name");

  url.hash = "";
  return Result.ok(url);
}
