/**
 * Ask for DNS records over HTTPS, from anywhere that has `fetch`.
 *
 * It speaks the standard format (RFC 8484), so any server that follows it works. It asks Cloudflare unless you
 * say otherwise.
 * @module
 */

import { encodeUrl } from "../../encoding/base64.ts";
import { Http, type HttpOptions, type Retry } from "../../http/http.ts";
import { Result } from "../../result.ts";
import { failed, notFound } from "./errors.ts";
import type { DomainName } from "../host.ts";
import type { RecordOf, RecordType, Resolver } from "./index.ts";
import { decodeAnswer, encodeQuery } from "./wire.ts";

/** Which server to ask, and how. */
export interface DohOptions {
  /** Any server of RFC 8484, such as `https://dns.google/dns-query`. Default: `https://cloudflare-dns.com/dns-query`. */
  readonly url?: string | URL;
  /** Such as the key of a private server. */
  readonly headers?: Readonly<Record<string, string>>;
  /** For each question, with its retries. Default: 5,000. */
  readonly timeoutMs?: number;
  /** Ask again when the server does not answer. Default: no. */
  readonly retry?: Retry;
  /** What to send with. Default: the global `fetch`. */
  readonly fetch?: HttpOptions["fetch"];
}

const CODES: Record<number, string> = {
  1: "the server did not understand",
  2: "the server failed",
  4: "the server cannot do it",
  5: "the server refused",
};

/**
 * Ask over HTTPS (RFC 8484). It only needs `fetch`, so it runs anywhere.
 *
 * ```ts
 * import { resolver } from "cerojs/net/dns/doh";
 *
 * const dns = resolver({ timeoutMs: 2_000, retry: { times: 2 } });
 * ```
 */
export function resolver(options: DohOptions = {}): Resolver {
  const {
    url = "https://cloudflare-dns.com/dns-query",
    headers,
    timeoutMs = 5_000,
    retry,
    fetch,
  } = options;
  return {
    resolve: <T extends RecordType>(name: DomainName, type: T) => {
      const to = Result.try(
        () => {
          const to = new URL(url);
          to.searchParams.set("dns", encodeUrl(encodeQuery(name, type)));
          return to;
        },
        (cause: unknown) => failed(name, type, "the url of the server is not valid", false, cause),
      );
      if (!to.ok) return Result.fromAsync(async () => to);
      return Http.get(to.value, {
        headers: { ...headers, accept: "application/dns-message" },
        timeoutMs,
        retry,
        fetch,
      })
        .bytes()
        .mapError((cause) =>
          failed(
            name,
            type,
            cause.message,
            cause._tag !== "StatusError" || cause.status === 429 || cause.status >= 500,
            cause,
          ),
        )
        .flatMap((bytes) =>
          Result.try(
            () => decodeAnswer(bytes, type),
            (cause) => failed(name, type, (cause as Error).message, false, cause),
          ),
        )
        .flatMap(({ code, records }) => {
          if (code !== 0 && code !== 3)
            return Result.error(
              failed(name, type, CODES[code] ?? `code ${code}`, code === 2, undefined),
            );
          return code === 0 && records.length
            ? Result.ok(records as RecordOf<T>[])
            : Result.error(notFound(name, type));
        });
    },
  };
}
