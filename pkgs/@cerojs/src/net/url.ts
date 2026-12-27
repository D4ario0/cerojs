/**
 * Check a URL that someone else gave you, before your server calls it.
 *
 * "Enter the address of your webhook" is an invitation. Someone writes `http://169.254.169.254`, where many
 * clouds keep the credentials of the machine, and your server goes and reads them. `parsePublic` only lets
 * through a public name over `https`, and says why when it does not.
 *
 * For everything else there is the native `URL`.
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

/** The text is not a complete URL, or its host is not a valid name. */
export class UrlError extends /* @__PURE__ */ TaggedError("UrlError")<{ message: string }> {}

/** What {@link parsePublic} found first, in this order. */
export type NotPublicReason = "scheme" | "credentials" | "port" | "ip" | "internal-name";

/** The URL is valid, but not one to call for someone else. */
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

// Names that only mean something inside a network, and those reserved so that they never exist.
const INTERNAL =
  /(^|\.)(localhost|localdomain|local|internal|intranet|private|lan|home|home\.arpa|corp|test|example|invalid|onion)$/;

const refuse = (reason: NotPublicReason) =>
  NotPublicUrl.fail({ reason, message: MESSAGES[reason] });

/**
 * Read a URL for your server to call, such as a webhook: `https`, on the default port, with a public
 * domain name and no user or password. The `#fragment` is removed.
 *
 * It only looks at the text, and a public name can still point to a private address. A redirect can lead
 * anywhere too, so send with `redirect: "manual"`.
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
