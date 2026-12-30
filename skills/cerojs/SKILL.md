---
name: cerojs
description: Write TypeScript with cerojs, a zero-dependency library where what can fail returns a Result. Use when code imports "cerojs" or "cerojs/*". Also use when a project with cerojs needs typed errors, HTTP with retries, webhooks, JSON, CSV, YAML or ZIP, crypto, JWT, logging, streams, state machines, DNS, dates, QR codes, barcodes or browser APIs.
---

# cerojs

Find the row of your task and read only that page. Do not fetch `llms-full.txt`: it is every page at once.

A page is at `https://d4ario0.github.io/cerojs/docs/<page>.md`.

## What do you need?

<!-- routes -->

| Task | Use | From | Page |
| --- | --- | --- | --- |
| Return a failure, join steps that can fail | `Result` | `cerojs` | `result` |
| Define an error | `TaggedError` | `cerojs` | `errors` |
| Model a value that is one of several, and read it back from storage | `TaggedEnum`, `TaggedClass`, `TaggedUnion` | `cerojs` | `tagged-everything` |
| Share a database or clients between operations | `Service` | `cerojs` | `first-service` |
| See several modules in one Worker | all of them | `cerojs` | `example` |
| Check unknown input that is not text | `Schema` | `cerojs` | `api/cerojs/schema` |
| Return a result from a Durable Object or over RPC | `Result.serialize` | `cerojs` | `errors` |
| Read JSON and check its shape | `Json` | `cerojs/encoding` | `api/encoding/json` |
| CSV, XML, YAML, TOML, Base64, hex, ZIP, PNG, gzip | `Csv`, `Yaml`, `Zip`... | `cerojs/encoding` | `api/encoding` |
| Call an API, with timeouts and retries | `Http`, `HttpClient` | `cerojs/http` | `api/http` |
| Sign or verify a webhook | `Webhook` | `cerojs/webhook` | `api/webhook` |
| Log, hide secrets | `Logger`, `Redacted` | `cerojs/logging` | `api/logging` |
| Send logs to Sentry or OpenTelemetry | `sink` | `cerojs/logging/sink/*` | `api/logging` |
| Log from Hono, Koa, Drizzle, Kysely, Better Auth, Effect | `logger` | `cerojs/logging/adapter/*` | `api/logging` |
| Hash, sign, encrypt, derive keys, random ids | `Hash`, `Aead`, `SecureRandom`... | `cerojs/crypto` | `api/crypto` |
| Verify a JWT | `Jwt`, `Jwks` | `cerojs/crypto/jose` | `api/crypto/jose` |
| Read a certificate | `X509` | `cerojs/crypto/x509` | `api/crypto/x509` |
| Open a `.p12` file | `Pkcs12` | `cerojs/crypto/pkcs12` | `api/crypto/pkcs12` |
| Parse numbers, round money, slugs, batches, idempotency | `Num`, `Str`, `Arr`, `Idempotent`... | `cerojs/utils` | `api/utils` |
| Hold a value that changes, model states | `Ref`, `Fsm` | `cerojs/state` | `api/state` |
| Data that arrives over time | `Stream` | `cerojs/stream` | `api/stream` |
| IPs, hosts, safe URLs, DNS | `Ip`, `Url`, `Dns`... | `cerojs/net` | `api/net` |
| Choose a DNS resolver | `resolver` | `cerojs/net/dns/*` | `api/net` |
| Dates and time zones | `Temporal` | `cerojs/time` | `api/time` |
| Write or read QR codes | `Qr`, `qrReader` | `cerojs/qr` | `api/qr` |
| Write or read barcodes | `Ean13`, `Code128`... | `cerojs/barcode` | `api/barcode` |
| Use the camera, and its pictures | `camera`, `frames` | `cerojs/browser/camera` | `api/browser/camera` |
| Keep a value in `localStorage` | `stored` | `cerojs/browser/storage` | `api/browser/storage` |
| Clipboard, location, permissions, vibration, download, share | one import each | `cerojs/browser/*` | `api/browser/<name>` |
| Read a result in a test | `expectOk`, `expectError` | `cerojs/testing` | `api/testing` |

<!-- /routes -->

React and Vue hooks are in `/react` and `/vue` of the same import, such as `cerojs/browser/camera/react`.

## Exact signatures

The installed types match the project's version, so they win over a page: follow `exports` in `node_modules/cerojs/package.json` to the `.d.ts`. Each has its docs and examples. If something you expect is not there, say so. Do not guess it.

## Rules

1. Write operations as `Result.fn("name")(function* () { ... })`, or `async function*`. `yield*` gives the value of a step, or ends with its failure.
2. Fail with `return yield* NotFound.make({ id })` in a generator, and `return NotFound.fail({ id })` in a plain function. Never return an error from a generator without `yield*`: it becomes the value.
3. Do not put `try/catch` around cerojs. Wrap only code that throws, with `Result.try(() => call(), (cause) => DbError.make({ cause }))`.
4. End with one `result.match({ Ok, ...tags })`. `Unknown` turns off the check for missing cases, so use it only when the other failures end the same way.
5. A `Result` is an object, so `if (result)` is always true. Check `result.ok`.
6. Do not return a `Result` over RPC. Use `Result.serialize`, and `Result.deserialize(data, [ErrorClasses])` on the other side. A `TaggedClass` or `TaggedEnum` value goes as `{ ...value }`, and comes back with `Plan.from(data)`.
7. Pass clients and bindings as arguments. Keep nothing in module variables that must outlive the request.
8. Look in the table before you add a dependency or write a helper.
