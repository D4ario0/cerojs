# cerojs

TypeScript libraries for serverless, released as separate packages that build on each other. The rewrite of `@d4ario0/*`: code is ported from there one module at a time, and its API is reconsidered on the way.

| Package  | Path           | Holds                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                     |
| -------- | -------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `cerojs` | `pkgs/@cerojs` | `Result`, `TaggedError`, `TaggedClass`, `TaggedEnum`, `TaggedUnion`, `Panic`, `Unknown`, `DeserializeError`, `Schema`, `Service`. `cerojs/encoding`: `Json`, `Utf8`, `Hex`, `Base64`, `Bytes`, `Csv`, `Toml`, `Xml`, `Yaml`, `Checksum`, `Compression`, `Png`, `Zip`. `cerojs/qr`: `Qr`, `svg`, `png`, `terminal`, `qrReader`. `cerojs/barcode`: `Code128`, `Ean13`, `Ean8`, `UpcA`, `svg`, `png`, `terminal`, `ean13Reader`, `ean8Reader`, `upcAReader`, `code128Reader`. `cerojs/browser/clipboard`: `copy`, `copier`. `cerojs/browser/storage`: `stored`. `cerojs/browser/camera`: `camera`, `devices`, `frames`. `cerojs/browser/geolocation`: `locate`, `watch`. `cerojs/browser/permissions`: `query`, `watch`. `cerojs/browser/vibration`: `vibrate`. `cerojs/browser/download`: `download`. `cerojs/browser/share`: `share`. `cerojs/crypto`: `Hash`, `Mac`, `Signature`, `Aead`, `ChaCha20`, `Cipher`, `Kdf`, `KeyFormat`, `KeyAgreement`, `KeyWrap`, `SecureRandom`, `Sha3`, `WebCrypto`. `cerojs/crypto/jose`: `Jwt`, `Jwks`. `cerojs/crypto/pkcs12`: `Pkcs12`. `cerojs/crypto/x509`: `X509`. `cerojs/utils`: `Num`, `CheckDigit`, `Str`, `Arr`, `Obj`, `Idempotent`. `cerojs/state`: `Ref`, `Fsm`. `cerojs/http`: `Http`, `HttpClient`, `HttpStatus`. `cerojs/logging`: `Logger`, `Sink`, `Redacted`. `cerojs/logging/sink/otlp` and `cerojs/logging/sink/sentry`: each exports `sink`. `cerojs/logging/adapter/<name>`, one each for `hono`, `koa`, `drizzle`, `kysely`, `better-auth` and `effect`: each exports `logger`. `cerojs/net`: `Ip`, `IpInterface`, `Host`, `Url`, `Dns`, `AddressResolver`. `cerojs/net/dns/doh` and `cerojs/net/dns/node`: each exports `resolver`. `cerojs/stream`: `Stream`. `cerojs/time`: `Temporal`. `cerojs/testing`: `expectOk`, `expectError`. `cerojs/webhook`: `Webhook` |

`pkgs/_internal` is for vendored third-party source. It is not a workspace package. `temporal-polyfill` there is generated by `pnpm vendor:temporal <version>`: do not edit it. `noble` is generated by `pnpm vendor:noble <package>@<version>`, from the entries listed in its script: do not edit it either.

`pkgs/_wasm` has the Rust of the readers in `cerojs/qr` and `cerojs/barcode`, without crates. After a change run `pnpm wasm:build`, which writes the modules to `src/_internal/wasm/`: do not edit those. See its README.

## What gets in

- A module enters when you would otherwise install a package for it, or rewrite it in every project.
- A new package needs its own release cadence, a third-party peer or a separate domain. Bundle size is not a reason, tree-shaking covers it.
- One way to do each thing. No alias exports, and nothing that only renames a native method (`text.trim()`, not `Str.trim(text)`). The predicates of `Num` are the exception: `isInt` and `isFloat` stay, so that all the checks of a number read the same.
- `cerojs` holds the building blocks every module uses. Everything else is grouped by area, one folder and one entrypoint each: `src/encoding/` is `cerojs/encoding`. A module is exported from one entrypoint only.
- No in-process schedulers, cron or queues. The platform owns time.
- Identity belongs to Better Auth: no sessions, passwords, one-time codes, passkeys or issuing tokens. Verifying a token that it or another service issued is ours.

## Rules

- Importing a module does no work: no timers, I/O or random values at module scope. `test/workers.test.ts` runs the package in workerd, which rejects those.
- Nothing assumes memory survives the request. Platform bindings are arguments, never globals.
- Each module opens with a `@module` comment: what it is in one sentence, then the problem it solves, then the details. It is the page of the module in `site/docs`. Leave a blank line after it, or the build drops it from the types.
- Source and test files are kebab-case. `src/_internal/` is private to its package.
- A function that can use the platform or our own code gives the same result either way and takes `native` to choose. The default is the platform, except where a measurement shows ours is faster. Test both ways.
- No third-party runtime dependencies. Other packages take `cerojs` as a peer dependency.
- Two copies of cerojs can end up in one bundle. Check our own classes with `hasBrand` (`src/_internal/brand.ts`), not `instanceof`.
- Third-party code keeps its license next to it, is credited in the package's `NOTICE`, and its license reaches `dist/` through `pack.copy`.
- Each public import has a limit in `test/size.test.ts`. Raise one only on purpose, and update the table in the root `README.md`. The build copies that file into the package for npm: do not edit the copy.

## Errors

- Operations that can fail in an expected way return `Result` or `AsyncResult` and are written with `Result.fn("name")`. They do not throw.
- Every failure is a documented tagged error, including bad input and a value with no JSON form. A schema that throws is wrapped into one, and an argument that makes no sense, such as a negative number of decimals, is a tagged error too, not a crash. A lookup or total with nothing to return gives `undefined`. Options that often come from a form, a URL or storage are input: `cerojs/qr` and `cerojs/barcode` have no `Panic`, and their renderers give an `InvalidDrawing`, and an `Fsm` gives an `UnknownVariant` for what was saved, a `StoreError` when the store throws and a `RunFailed` when a `run` does.
- Tags are plain names without dots (`JsonError`, not `Json.JsonError`), so `match` cases need no quotes.
- One `TaggedError` class per failure, created with `BadLink.make({ ... })`, not `new`. In a plain function, also inside `Result.fn`, return `BadLink.fail({ ... })`, in a generator `yield* BadLink.make({ ... })`. `Result.error(error)` is for an error you already have. Handle a result with one `result.match({ Ok, ...tags })`. Add `Unknown` only when the remaining failures really end the same way, since it turns off the check for missing cases. `Panic` is a defect. cerojs ships without defects, so it never creates or throws one, and no `Result` carries one.
- A result leaves a Durable Object or service binding through `Result.serialize`, and comes back with `Result.deserialize(data, [ErrorClasses])`. Never return a `Result` over RPC.
- A value of a `TaggedClass` or `TaggedEnum` goes over RPC as `{ ...value }`, and comes back with `from` of its union or enum. The method takes `TaggedUnion.Data`, not the class.
- In tests, read results with `expectOk(result)` and `expectError(result, "Tag")` from `cerojs/testing`.
- Use `Result.try` only around code that throws, and map what it throws to a tagged error. What writes a value in a format fails with `NotWritable`, from `src/encoding/not-writable.ts`.
- No exception leaves a public function. Code inside may throw, as a parser does to get out of a deep call, if the public function catches it. What it does not recognize becomes the `cause` of the error of the module, and is not thrown again. Every failure is a tagged error that its module lists in the docs.
- When there is no `Result` to give, such as in `Csv.table` or `Jwks.remote`, which run at module scope, a bad argument is a failure of what you call next.
- A yes or no that guards something, such as `Signature.verify`, is a plain boolean and `false` when it cannot tell. A `Result` is an object, so `if (await verify(...))` would always pass, and TypeScript does not warn.
- What a callback of the user throws is theirs, and goes on as it is: the function of a `map`, a listener of a `Ref`, the `output` of a route. The exception is work that we run for them and whose failure has a name, such as the `run` of an `Fsm`.
- `Panic` is a foreign citizen: cerojs recognizes one thrown by other code (`Panic.is`), and never creates one.
- These throw, since they have no `Result` to give, and there are no others: `getOrThrow`, a `match` that misses a case and a class made with data that is not its own (a `TypeError`, which only happens in code without types), the import of `cerojs/time` in a runtime without `Temporal` where the polyfill was left out, and `cerojs/testing`.

## Adapters

The port lives in the package that uses it, the user passes in their own client, and every adapter runs the port's shared test suite. Do not add a port before it has two real implementations.

- Describe only the part of the client that is used, as an interface of ours. Never import the SDK in `src/`, not even its types: they would end up in our `.d.ts`.
- The SDK is a devDependency. Test the adapter with it once, against a fake server or transport.

`Sink` in `cerojs/logging` is the first: adapters in `src/logging/sink/`, each its own entrypoint that exports `sink`, except the console, which is the default and stays in `cerojs/logging` as `Sink.console`. Shared tests in `test/support/sink-contract.ts`. `src/logging/adapter/` is the other direction: each file makes a library write to our `Logger`. Each one exports `logger`, since the path already names the library, and is its own entrypoint, `cerojs/logging/adapter/hono`, with no index that exports them all. A new one goes into `exports` and `publishConfig.exports` in `package.json`, and `pack.entry` in `vite.config.ts`. Same rules, tested with the real library in `test/adapter.test.ts`.

`Dns.Resolver` in `cerojs/net` is the second: adapters in `src/net/dns/`, each its own entrypoint that exports `resolver`. Shared tests in `test/support/dns-contract.ts`, against the server in `test/support/dns-server.ts`.

In the browser, each thing has a folder: `index.ts` with the plain version, and next to it a hook for each framework. `src/browser/clipboard/react.ts` is `cerojs/browser/clipboard/react`. There is no `cerojs/browser` index. `Ref` has the same layout: `cerojs/state/ref/react`. They are the only files that import a library, since a hook cannot work without its framework: it is an optional peer and a devDependency. Keep them thin. State lives in the core as a `Ref`, and `test/browser-hooks.test.ts` runs the same tests on every framework. Svelte has none because a `Ref` is already a store. Something without state, like `vibration`, has no hooks: they would only rename it.

## Docs

- The guide in `site/docs/content/docs` builds one order service. Its code blocks with a `title` are copies of the files in `pkgs/@cerojs/test/guide`, which are typechecked and tested: change both. `pnpm check:docs` fails when they differ, or when a link in the guide is dead.
- `skills/cerojs/SKILL.md` is a router for agents: a table from a task to the one page to read. `llms.txt` shows the same table. A new entrypoint needs a row. Keep it under 7,000 characters, and put the details in the page.

## Commands

`pnpm typecheck`, `pnpm test`, `pnpm check:docs`, `pnpm build`, and `pnpm check:packages` after a build.

## Releases

A change that users see needs a changeset: `pnpm changeset`, committed with the change. Nothing is published yet, so `release.yml` only runs when started by hand. It turns pending changesets into a "Version packages" PR. Running it again after that PR is merged publishes to npm. A new package goes into `check:packages` in the root `package.json` and needs its own trusted publisher on npm.
