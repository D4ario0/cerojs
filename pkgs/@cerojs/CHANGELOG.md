# cerojs

## 0.2.1

### Patch Changes

- 753e474: Rewrite and expand the TSDoc and the guide: clearer sentences, and the errors and limits of each function.
- ea38bd5: Fix four bugs: compression and ZIP writing no longer hang when a source throws, `timeoutMs` and `signal` end a call that waits for an auth token, `Obj.equals` tells apart objects such as two `URL`s, and the type of `getOrElse` no longer promises a `Promise` that a success does not give.

## 0.2.0

### Minor Changes

- 43ebd76: An `Fsm` fails with the `UnknownVariant` of `TaggedUnion` for saved data that is not one of its states. `Fsm.UnknownState` is gone: rename the `UnknownState` case of a `match` to `UnknownVariant`. Its `revive` is now called `from`, as in `TaggedUnion`. A state whose class has a constructor that does not take its data no longer compiles, since its saved data came back wrong, and a state with fields in the body of its class can now be read back.
- 43ebd76: `TaggedEnum` makes the variants of a value from functions, without a class for each. `TaggedUnion` joins the classes of `TaggedClass`. Both have `from`, which makes a value again from stored data or fails with an `UnknownVariant`, `is`, and `variants` for `Fsm.define`. `TaggedUnion.Data` and `TaggedEnum.Data` are the types of the plain data, for the arguments of an RPC method.

### Patch Changes

- 43ebd76: `Result.serialize` of a value of a `TaggedClass` no longer compiles in `Result.deserialize`, since RPC refuses it. Send its data with `result.map(value => ({ ...value }))`.

## 0.1.1

### Patch Changes

- 4c8a070: A shorter README: every module with its size and a link to its docs.

## 0.1.0

### Minor Changes

- 30a5e37: `CheckDigit` in `cerojs/utils`: `luhn` and `isLuhn` for card numbers and IMEIs, and `weighted` for standards with their own weights and modulus, such as EAN and ISBN-10.
- 30a5e37: `cerojs/crypto`, `cerojs/crypto/*` and `cerojs/webhook` no longer throw. What can fail returns a `Result`, with a `CryptoError` for an argument that makes no sense or a platform without Web Crypto. `verify` of `Mac` and `Signature` stays a boolean, and is `false` for those.
- 30a5e37: First release: `Result`, `TaggedError`, `TaggedClass`, `Panic` and `Unknown`, `Result.serialize` for Durable Objects and service bindings, `Schema`, `Service` for operations that share their dependencies, `Json`, `Utf8`, `Hex`, `Base64`, `Bytes`, `Csv`, `Toml`, `Xml` and `Yaml` in `cerojs/encoding`, `Checksum` and `Compression` in `cerojs/encoding`, `Zip` for reading and writing ZIP archives, `Png` for writing images, `Num`, `Str` and `Arr` in `cerojs/utils`, `Ref` and `Fsm` in `cerojs/state`, hashes, SHA-3 included, signatures, encryption with AES and ChaCha20, keys and ids in `cerojs/crypto`, `X509` to read certificates in `cerojs/crypto/x509`, `Pkcs12` to open `.p12` files in `cerojs/crypto/pkcs12`, `Jwt` and `Jwks` to verify tokens in `cerojs/crypto/jose`, `copy` in `cerojs/browser/clipboard` and `stored` in `cerojs/browser/storage`, the camera with its torch and its pictures in `cerojs/browser/camera`, the location in `cerojs/browser/geolocation`, what the user allowed in `cerojs/browser/permissions`, `vibrate` in `cerojs/browser/vibration`, `download` in `cerojs/browser/download`, `share` in `cerojs/browser/share`, with hooks for React and Vue, `Http`, `HttpClient` and `HttpStatus` in `cerojs/http`, `Logger`, `Redacted` and `Sink` in `cerojs/logging`, sinks for Sentry and OpenTelemetry in `cerojs/logging/sink/*`, adapters for Hono, Koa, Drizzle, Kysely, Better Auth and Effect 4 in `cerojs/logging/adapter/*`, `Ip`, `IpInterface`, `Host`, `Url`, `Dns` and `AddressResolver` in `cerojs/net`, resolvers over HTTPS and `node:dns` in `cerojs/net/dns/*`, `Stream` in `cerojs/stream`, `Temporal` in `cerojs/time`, `Qr` in `cerojs/qr` and `Code128`, `Ean13`, `Ean8` and `UpcA` in `cerojs/barcode`, each with renderers for SVG, PNG and the terminal, and readers that find the code in an image, `Webhook` to sign and check Standard Webhooks in `cerojs/webhook`, and test helpers in `cerojs/testing`.
- 30a5e37: `cerojs/http` and `cerojs/net` no longer throw. An option that makes no sense is a `FetchError` and nothing is sent. `Ip.network`, `IpInterface.make`, `IpInterface.network` and `Host.withPort` return a `Result`.
- 30a5e37: `Idempotent.key` in `cerojs/utils`: a SHA-256 key from a seed of the operation's parts, with sorted keys, so retries get the same key.
- 30a5e37: Add `Jwk` to `cerojs/crypto/jose`: `importPublic` reads a public key from its JWK for an algorithm, `exportPublic` writes one back out, and `thumbprint` gives the RFC 7638 thumbprint. Adds `InvalidJwk`.
- 30a5e37: cerojs never creates a `Panic` any more. `Result.deserialize` can fail with a `DeserializeError`, `download` with a `DownloadUnavailable`, and the readers of codes with an `InvalidImage`. `frames` gives a `Result` for each picture, with a `FramesError` as the last one. `vibrate` does nothing for a pattern that is not one. A `match` without a case throws a `TypeError`, in code without types.
- 30a5e37: `cerojs/encoding` and `Schema` no longer throw. `stringify` and `encode` return a `Result` with a `NotWritable`, `Png` has a `PngError`, `Compression.compress` a `CompressionError`, and a schema that throws or is asynchronous where it cannot be is a `SchemaError`.
- 30a5e37: `Obj` in `cerojs/utils`: `pick` and `omit` copy or drop typed keys, and `equals` compares values by content.
- 30a5e37: `Stream` ends with an `InvalidCount` for a count that makes no sense, instead of throwing. `Logger.make` uses the default for an unknown level and says so on the console. What a listener of a `Ref` throws comes out of `set` as it is, and everything that the `run` of an `Fsm` throws is a `RunFailed`. A `ReadableStream` that breaks while it is read, such as a body whose connection is lost, is a `ReadError`, and a `ZipError` inside `Zip.write`.

### Patch Changes

- 30a5e37: `Signature.verify`, `Jwt.verify` and `X509.verify` refuse an RSA-PSS signature that lost its leading zero, which Node takes.
