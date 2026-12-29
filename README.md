# cerojs

The TypeScript you deserve. Built for serverless, with zero third-party dependencies.

```sh
pnpm add cerojs
```

```ts
import { Result, TaggedError } from "cerojs";

class InvalidId extends TaggedError("InvalidId")<{ input: string }> {}

const parseId = Result.fn("parseId")(function* (input: string) {
  const id = Number(input);
  if (!Number.isInteger(id)) return yield* InvalidId.make({ input });
  return id;
}); // (input: string) => Result<number, InvalidId>

// Leave a case out and it does not compile.
parseId("42").match({
  Ok: (id) => `User ${id}`,
  InvalidId: (e) => `Not an id: ${e.input}`,
});
```

[Get started](https://d4ario0.github.io/cerojs/docs/getting-started) · [Docs](https://d4ario0.github.io/cerojs/docs) · [API reference](https://d4ario0.github.io/cerojs/docs/api/cerojs)

## Modules

The size is what importing only that module adds to an app, in KB, bundled with esbuild, minified and gzipped. Most include `Result`, 2.4 KB, which an app ships once.

| Import | KB |
| --- | --: |
| Everything, without `Temporal` | 114 KB |

### Core

`cerojs`

| Module | For | KB |
| --- | --- | --: |
| [`Result`](https://d4ario0.github.io/cerojs/docs/api/cerojs/result) | Operations that can fail | 2.4 |
| [`TaggedError`](https://d4ario0.github.io/cerojs/docs/api/cerojs/tagged-error) | The ways they fail | 2.4 |
| [`TaggedClass`](https://d4ario0.github.io/cerojs/docs/api/cerojs/tagged-class) | Classes with a tag | 0.4 |
| [`TaggedEnum`](https://d4ario0.github.io/cerojs/docs/api/cerojs/tagged-enum) | Variants without writing classes | 2.7 |
| [`TaggedUnion`](https://d4ario0.github.io/cerojs/docs/api/cerojs/tagged-union) | Tagged classes, read back from data | 2.5 |
| [`Panic`](https://d4ario0.github.io/cerojs/docs/api/cerojs/panic) | Bugs | 0.4 |
| [`Schema`](https://d4ario0.github.io/cerojs/docs/api/cerojs/schema) | Checking input with Zod, Valibot or any Standard Schema | 2.7 |
| [`Service`](https://d4ario0.github.io/cerojs/docs/api/cerojs/service) | Operations that share their dependencies | 2.4 |

### Encoding

`cerojs/encoding`

| Module | For | KB |
| --- | --- | --: |
| [`Json`](https://d4ario0.github.io/cerojs/docs/api/encoding/json) | JSON, checked with a schema | 2.8 |
| [`Csv`](https://d4ario0.github.io/cerojs/docs/api/encoding/csv) | CSV, also as a stream | 5.8 |
| [`Xml`](https://d4ario0.github.io/cerojs/docs/api/encoding/xml) | XML | 6.5 |
| [`Yaml`](https://d4ario0.github.io/cerojs/docs/api/encoding/yaml) | YAML | 12.0 |
| [`Toml`](https://d4ario0.github.io/cerojs/docs/api/encoding/toml) | TOML | 6.3 |
| [`Utf8`](https://d4ario0.github.io/cerojs/docs/api/encoding/utf8) | Text and bytes | 2.5 |
| [`Hex`](https://d4ario0.github.io/cerojs/docs/api/encoding/hex) | Hexadecimal | 2.8 |
| [`Base64`](https://d4ario0.github.io/cerojs/docs/api/encoding/base64) | Base64 and Base64url | 3.3 |
| [`Bytes`](https://d4ario0.github.io/cerojs/docs/api/encoding/bytes) | Joining, comparing and searching bytes | 3.0 |
| [`Checksum`](https://d4ario0.github.io/cerojs/docs/api/encoding/checksum) | CRC-32, CRC-32C and FNV-1a | 0.8 |
| [`Compression`](https://d4ario0.github.io/cerojs/docs/api/encoding/compression) | gzip and deflate | 4.7 |
| [`Png`](https://d4ario0.github.io/cerojs/docs/api/encoding/png) | Writing PNG images | 6.0 |
| [`Zip`](https://d4ario0.github.io/cerojs/docs/api/encoding/zip) | Reading and writing ZIP archives | 8.6 |

### Utils

`cerojs/utils`

| Module | For | KB |
| --- | --- | --: |
| [`Num`](https://d4ario0.github.io/cerojs/docs/api/utils/num) | Rounding, parsing and totals | 4.5 |
| [`Str`](https://d4ario0.github.io/cerojs/docs/api/utils/str) | Cases, slugs and truncating | 3.3 |
| [`Arr`](https://d4ario0.github.io/cerojs/docs/api/utils/arr) | Arrays | 2.7 |
| [`Obj`](https://d4ario0.github.io/cerojs/docs/api/utils/obj) | `pick`, `omit` and `equals` | 0.7 |
| [`CheckDigit`](https://d4ario0.github.io/cerojs/docs/api/utils/check-digit) | Luhn and weighted check digits | 2.8 |
| [`Idempotent`](https://d4ario0.github.io/cerojs/docs/api/utils/idempotent) | Idempotency keys | 2.9 |

### State and streams

`cerojs/state` and `cerojs/stream`

| Module | For | KB |
| --- | --- | --: |
| [`Ref`](https://d4ario0.github.io/cerojs/docs/api/state/ref) | A value that tells when it changes, with hooks for React and Vue | 0.4 |
| [`Fsm`](https://d4ario0.github.io/cerojs/docs/api/state/fsm) | State machines | 3.4 |
| [`Stream`](https://d4ario0.github.io/cerojs/docs/api/stream) | Data that arrives over time | 3.9 |

### HTTP and network

`cerojs/http`, `cerojs/webhook`, `cerojs/net`

| Module | For | KB |
| --- | --- | --: |
| [`Http`](https://d4ario0.github.io/cerojs/docs/api/http) | `fetch` with timeouts and retries | 4.0 |
| [`HttpClient`](https://d4ario0.github.io/cerojs/docs/api/http) | Typed API clients | 5.3 |
| [`HttpStatus`](https://d4ario0.github.io/cerojs/docs/api/http) | Status codes by name | 0.4 |
| [`Webhook`](https://d4ario0.github.io/cerojs/docs/api/webhook) | Signing and checking Standard Webhooks | 4.5 |
| [`Ip`](https://d4ario0.github.io/cerojs/docs/api/net/ip) | IP addresses and networks | 3.9 |
| [`IpInterface`](https://d4ario0.github.io/cerojs/docs/api/net/ip-interface) | An address with its network | 3.3 |
| [`Host`](https://d4ario0.github.io/cerojs/docs/api/net/host) | Host names and ports | 3.6 |
| [`Url`](https://d4ario0.github.io/cerojs/docs/api/net/url) | URLs that are safe to fetch | 3.5 |
| [`Dns`](https://d4ario0.github.io/cerojs/docs/api/net/dns) | DNS lookups | 2.8 |
| [`AddressResolver`](https://d4ario0.github.io/cerojs/docs/api/net/address-resolver) | The addresses of a host | 3.8 |
| [`cerojs/net/dns/doh`](https://d4ario0.github.io/cerojs/docs/api/net/dns/doh) | DNS over HTTPS | 5.7 |
| [`cerojs/net/dns/node`](https://d4ario0.github.io/cerojs/docs/api/net/dns/node) | DNS with `node:dns` | 3.5 |

### Crypto

`cerojs/crypto`, `cerojs/crypto/jose`, `cerojs/crypto/x509`, `cerojs/crypto/pkcs12`

| Module | For | KB |
| --- | --- | --: |
| [`Hash`](https://d4ario0.github.io/cerojs/docs/api/crypto/hash) | SHA-2 hashes | 2.8 |
| [`Sha3`](https://d4ario0.github.io/cerojs/docs/api/crypto/sha3) | SHA-3 hashes | 5.9 |
| [`Mac`](https://d4ario0.github.io/cerojs/docs/api/crypto/mac) | HMAC | 3.1 |
| [`Signature`](https://d4ario0.github.io/cerojs/docs/api/crypto/signature) | Signatures | 3.4 |
| [`Aead`](https://d4ario0.github.io/cerojs/docs/api/crypto/aead) | AES-GCM encryption | 3.3 |
| [`ChaCha20`](https://d4ario0.github.io/cerojs/docs/api/crypto/chacha20) | ChaCha20-Poly1305 encryption | 7.9 |
| [`Cipher`](https://d4ario0.github.io/cerojs/docs/api/crypto/cipher) | AES without authentication, for older formats | 3.3 |
| [`Kdf`](https://d4ario0.github.io/cerojs/docs/api/crypto/kdf) | Deriving keys: HKDF and PBKDF2 | 3.1 |
| [`KeyAgreement`](https://d4ario0.github.io/cerojs/docs/api/crypto/key-agreement) | A shared key between two sides | 3.2 |
| [`KeyFormat`](https://d4ario0.github.io/cerojs/docs/api/crypto/key-format) | Reading and writing keys | 4.5 |
| [`KeyWrap`](https://d4ario0.github.io/cerojs/docs/api/crypto/key-wrap) | Encrypting keys | 3.4 |
| [`SecureRandom`](https://d4ario0.github.io/cerojs/docs/api/crypto/secure-random) | Random bytes, UUIDs and ULIDs | 3.5 |
| [`WebCrypto`](https://d4ario0.github.io/cerojs/docs/api/crypto/web-crypto) | The Web Crypto of the platform | 2.5 |
| [`Jwt`](https://d4ario0.github.io/cerojs/docs/api/crypto/jose/jwt) | Verifying tokens | 5.4 |
| [`Jwks`](https://d4ario0.github.io/cerojs/docs/api/crypto/jose/jwks) | The public keys of an issuer | 5.1 |
| [`Jwk`](https://d4ario0.github.io/cerojs/docs/api/crypto/jose/jwk) | Public keys as JSON | 4.0 |
| [`X509`](https://d4ario0.github.io/cerojs/docs/api/crypto/x509/x509) | Certificates | 10.6 |
| [`Pkcs12`](https://d4ario0.github.io/cerojs/docs/api/crypto/pkcs12/pkcs12) | Opening `.p12` files | 10.4 |

### Logging

`cerojs/logging`

| Module | For | KB |
| --- | --- | --: |
| [`Logger`](https://d4ario0.github.io/cerojs/docs/api/logging) | Structured logs | 2.5 |
| [`Sink`](https://d4ario0.github.io/cerojs/docs/api/logging) | Where logs go | 0.7 |
| [`Redacted`](https://d4ario0.github.io/cerojs/docs/api/logging) | Keeping secrets out of logs | 0.2 |
| [`cerojs/logging/sink/otlp`](https://d4ario0.github.io/cerojs/docs/api/logging/sink/otlp) | OpenTelemetry | 5.0 |
| [`cerojs/logging/sink/sentry`](https://d4ario0.github.io/cerojs/docs/api/logging/sink/sentry) | Sentry | 0.5 |
| [`cerojs/logging/adapter/hono`](https://d4ario0.github.io/cerojs/docs/api/logging/adapter/hono) | Logs of Hono | 0.3 |
| [`cerojs/logging/adapter/koa`](https://d4ario0.github.io/cerojs/docs/api/logging/adapter/koa) | Logs of Koa | 0.4 |
| [`cerojs/logging/adapter/drizzle`](https://d4ario0.github.io/cerojs/docs/api/logging/adapter/drizzle) | Logs of Drizzle | 0.1 |
| [`cerojs/logging/adapter/kysely`](https://d4ario0.github.io/cerojs/docs/api/logging/adapter/kysely) | Logs of Kysely | 0.2 |
| [`cerojs/logging/adapter/better-auth`](https://d4ario0.github.io/cerojs/docs/api/logging/adapter/better-auth) | Logs of Better Auth | 0.2 |
| [`cerojs/logging/adapter/effect`](https://d4ario0.github.io/cerojs/docs/api/logging/adapter/effect) | Logs of Effect | 0.6 |

### QR codes and barcodes

`cerojs/qr` and `cerojs/barcode`

| Module | For | KB |
| --- | --- | --: |
| [`Qr`](https://d4ario0.github.io/cerojs/docs/api/qr) | Making QR codes | 6.9, 8.2 with `svg`, 10.7 with `png` |
| [`qrReader`](https://d4ario0.github.io/cerojs/docs/api/qr) | Reading QR codes | 21.0 |
| [`Code128`](https://d4ario0.github.io/cerojs/docs/api/barcode) | Making Code 128 | 3.4, 4.7 with `svg`, 8.2 with `png` |
| [`Ean13`, `Ean8`, `UpcA`](https://d4ario0.github.io/cerojs/docs/api/barcode) | Making product barcodes | 3.0 each |
| [`code128Reader`, `ean13Reader`, `ean8Reader`, `upcAReader`](https://d4ario0.github.io/cerojs/docs/api/barcode) | Reading barcodes | 7.5 each |

### Browser

`cerojs/browser/<name>`, those that keep state also with hooks for React and Vue

| Module | For | KB |
| --- | --- | --: |
| [`storage`](https://d4ario0.github.io/cerojs/docs/api/browser/storage) | Values in `localStorage` | 0.7 |
| [`clipboard`](https://d4ario0.github.io/cerojs/docs/api/browser/clipboard) | Copying text | 2.4 |
| [`camera`](https://d4ario0.github.io/cerojs/docs/api/browser/camera) | The camera, its torch and its pictures | 4.4 |
| [`geolocation`](https://d4ario0.github.io/cerojs/docs/api/browser/geolocation) | The location | 3.0 |
| [`permissions`](https://d4ario0.github.io/cerojs/docs/api/browser/permissions) | What the user allowed | 2.9 |
| [`vibration`](https://d4ario0.github.io/cerojs/docs/api/browser/vibration) | Vibrating | 0.5 |
| [`download`](https://d4ario0.github.io/cerojs/docs/api/browser/download) | Saving a file | 2.6 |
| [`share`](https://d4ario0.github.io/cerojs/docs/api/browser/share) | The share dialog | 2.5 |

### Time and testing

`cerojs/time` and `cerojs/testing`

| Module | For | KB |
| --- | --- | --: |
| [`Temporal`](https://d4ario0.github.io/cerojs/docs/api/time) | Dates and time zones | 22.8, or 0.5 where the platform has it |
| [`expectOk`, `expectError`](https://d4ario0.github.io/cerojs/docs/api/testing) | Reading results in tests | 0.5 |

## License

[Apache-2.0](https://github.com/D4ario0/cerojs/blob/main/LICENSE). Third-party code is credited in [NOTICE](https://github.com/D4ario0/cerojs/blob/main/pkgs/@cerojs/NOTICE).
