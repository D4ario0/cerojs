# cerojs

The TypeScript you deserve. Built for serverless, with zero third-party dependencies.

`Result` for operations that can fail, `TaggedError` for the ways they fail, `Panic` for bugs.

```ts
import { Result, TaggedError } from "cerojs";

class InvalidId extends TaggedError("InvalidId")<{ input: string }> {}
class NotFound extends TaggedError("NotFound")<{ id: number }> {}

const parseId = Result.fn("parseId")(function* (input: string) {
  const id = Number(input);
  if (!Number.isInteger(id)) return yield* InvalidId.make({ input });
  return id;
}); // (input: string) => Result<number, InvalidId>

const findUser = Result.fn("findUser")(async function* (input: string) {
  const id = yield* parseId(input); // stops here if the id is invalid
  if (id !== 1) return yield* NotFound.make({ id });
  return { id, name: "Ada" };
}); // (input: string) => AsyncResult<{ id: number; name: string }, InvalidId | NotFound>

export default {
  async fetch(request: Request) {
    // Leave a case out and it does not compile.
    return findUser(new URL(request.url).pathname.slice(1)).match({
      Ok: (user) => Response.json(user),
      InvalidId: (e) => new Response(`Not an id: ${e.input}`, { status: 400 }),
      NotFound: (e) => new Response(`No user ${e.id}`, { status: 404 }),
    });
  },
};
```

## What it has

| Import from            | For                                                                       |
| ---------------------- | ------------------------------------------------------------------------- |
| `cerojs`               | [`Result`, tagged errors and classes, `Panic`, `Schema`, `Service`](#results) |
| `cerojs/encoding`      | [JSON, CSV, XML, YAML, TOML, Base64, ZIP and more](#encoding)             |
| `cerojs/utils`         | [Numbers, strings and arrays](#utils)                                      |
| `cerojs/state`         | [Values that change, and state machines](#state)                           |
| `cerojs/barcode`       | [Writing and reading barcodes, for products and labels](#barcodes)              |
| `cerojs/browser/*`     | [Storage, clipboard, camera, location, sharing](#browser)                 |
| `cerojs/qr`            | [Writing and reading QR codes](#qr-codes)                                      |
| `cerojs/stream`        | [Data that arrives over time](#streams)                                   |
| `cerojs/crypto`        | [Hashes, signatures, encryption, keys and ids](#crypto)                   |
| `cerojs/crypto/x509`   | [Certificates, and who issued them](#certificates)                        |
| `cerojs/crypto/pkcs12` | [Opening `.p12` files](#p12-files)                                        |
| `cerojs/crypto/jose`   | [Verifying tokens (JWT)](#tokens)                                         |
| `cerojs/http`          | [`fetch` with timeouts and retries](#http)                                |
| `cerojs/webhook`       | [Signing and checking webhooks](#webhooks)                                |
| `cerojs/net`           | [IP addresses, host names, DNS, safe URLs](#network)                      |
| `cerojs/time`          | [`Temporal`](#time)                                                       |
| `cerojs/logging`       | [Structured logs, for the console, Sentry and OpenTelemetry](#logging)    |
| `cerojs/testing`       | [Reading results in tests](#testing)                                      |

Import only what you use: [each part has its size](#size), and a test that keeps it.

## Results

Tagged errors without the wrapping: `NotFound.fail({ id })` instead of `Result.error(new NotFound({ id }))`. There is one way to fail for each place. In a generator, stop with `return yield* NotFound.make({ id })`. In a plain function, `return NotFound.fail({ id })`. `Result.fn` takes both. For an error you already have, `Result.error(error)`.

`Unknown` is not the default: leave it out and the compiler makes you name every case, which is what you want for errors you wrote. It earns its place at a boundary with a third-party library, where you cannot enumerate every way its own code can fail and do not want to guess. Name the failures that are yours, such as `NotFound`, and let `Unknown` catch whatever the dependency throws, with the original in `cause`:

```ts
user.match({
  Ok: (user) => Response.json(user),
  NotFound: () => new Response(null, { status: 404 }),
  Unknown: (e) => {
    console.error(e.cause); // whatever the database client actually threw
    return new Response(null, { status: 500 });
  },
});
```

The cost: a failure you add later, of your own, also lands in `Unknown` without a compile error telling you to handle it. Reach for it at that boundary, not as a shortcut past naming your own errors.

Run operations at the same time with `Result.all`. You get every value, or the first failure in list order:

```ts
const loadAccount = Result.fn("loadAccount")(async function* (id: number) {
  const [user, orders] = yield* Result.all([getUser(id), getOrders(id)]);
  return { user, orders };
});

const users = await Result.all(ids.map(getUser)); // Result<User[], NotFound>
```

`TaggedClass` is the same idea for values that are not failures: one of several variants, such as a plan, a ticket or a payment method. Each can have its own fields and methods:

```ts
import { TaggedClass } from "cerojs";

class Free extends TaggedClass("Free") {}
class Pro extends TaggedClass("Pro")<{ seats: number }> {
  get priceCents() {
    return this.seats * 1_200;
  }
}
class Enterprise extends TaggedClass("Enterprise")<{ contract: string }> {}
type Tier = Free | Pro | Enterprise;

const label = (tier: Tier) =>
  tier.match({
    Free: () => "Free",
    Pro: (pro) => `Pro, ${pro.seats} seats`,
    Enterprise: (e) => `Contract ${e.contract}`,
  }); // Add a variant to Tier, and this stops compiling until it has its case

label(Pro.make({ seats: 5 })); // "Pro, 5 seats"
```

A database, JSON or a Durable Object carries data, not classes. Send `{ ...tier }`, and read it back with a schema:

```ts
const TierSchema = z.discriminatedUnion("_tag", [
  z.object({ _tag: z.literal("Free") }).transform(() => Free.make()),
  z.object({ _tag: z.literal("Pro"), seats: z.number() }).transform((data) => Pro.make(data)),
  z
    .object({ _tag: z.literal("Enterprise"), contract: z.string() })
    .transform((data) => Enterprise.make(data)),
]);

Json.decode(TierSchema, row.tier); // Result<Tier, JsonError | SchemaError>
```

`Service` is for operations that share their dependencies. The caller creates the clients and passes them in, and the methods read them as `this.deps`:

```ts
import { Service } from "cerojs";

class Accounts extends Service<{ users: UserStore; mailer: Mailer }> {
  invite(id: number) {
    return this.gen(async function* () {
      const user = yield* this.deps.users.find(id);
      yield* this.deps.mailer.send(user.email, "Welcome");
      return user;
    });
  } // AsyncResult<User, NotFound | MailError>
}

const accounts = Accounts.make({ users, mailer }); // inside the handler, where the bindings are
await accounts.invite(1);
```

`this.gen` keeps `this` and infers the errors. It does not catch: wrap a client that throws in `Result.try`.

A result does not survive structured clone, so a Durable Object or service binding returns it serialized. The caller lists the errors it can fail with and gets the real classes back:

```ts
// In the Durable Object
async reserve(n: number) {
  return Result.serialize(await reserve(this.ctx.storage, n));
}

// In the Worker
const result = Result.deserialize(await stub.reserve(7), [NumberUsed, SeriesClosed]); // or DeserializeError
```

Leave a class out and it does not compile. An error keeps its tag, fields and message. Its `cause` and stack stay behind, so log them where it failed. If the two sides disagree, as during a deploy, it is a `DeserializeError`. `deserialize` trusts the data: use it between Workers you deploy, and `Schema` for everything else.

## Encoding

Read input with any Standard Schema validator (Zod, Valibot, ArkType). Malformed text and a wrong shape are separate errors:

```ts
import { Json } from "cerojs/encoding";
import * as z from "zod";

const Order = z.object({
  id: z.number(),
  note: z.string(),
});

Json.decode(Order, await request.text()).match({
  Ok: (order) => Response.json(order),
  JsonError: () => new Response("Not JSON", { status: 400 }),
  SchemaError: (e) => Response.json(e.issues, { status: 422 }),
});
```

`Schema` comes from `cerojs`. The formats, and `Bytes` to work with raw bytes, come from `cerojs/encoding`:

| Module        | Functions                                                                                                        | Error                  |
| ------------- | ---------------------------------------------------------------------------------------------------------------- | ---------------------- |
| `Json`        | `parse`, `decode`, `stringify`                                                                                   | `JsonError`, `NotWritable` |
| `Utf8`        | `encode`, `decode`                                                                                               | `Utf8Error`            |
| `Hex`         | `encode`, `decode`                                                                                               | `HexError`             |
| `Base64`      | `encode`, `decode`, `encodeUrl`, `decodeUrl`                                                                     | `Base64Error`          |
| `Yaml`        | `parse`, `parseAll`, `decode`, `stringify`, `stringifyAll`                                                       | `YamlError`, `NotWritable` |
| `Toml`        | `parse`, `decode`, `stringify`                                                                                   | `TomlError`, `NotWritable` |
| `Csv`         | `table`, `parse`, `stringify`                                                                                    | `CsvError`, `NotWritable` |
| `Xml`         | `document`, `parse`, `Element`                                                                                   | `XmlError`, `NotWritable` |
| `Bytes`       | `concat`, `equals`, `equalsConstantTime`, `compare`, `startsWith`, `endsWith`, `indexOf`, `toBigInt`, `fromBlob` | `BlobReadError`        |
| `Checksum`    | `crc32`, `crc32c`, `fnv1a`                                                                                       | none, they do not fail |
| `Compression` | `compress`, `decompress`, `compressStream`, `decompressStream`                                                   | `CompressionError`     |
| `Png`         | `encode`, `encodeIndexed`                                                                                        | `PngError`             |
| `Zip`         | `write`, `read`                                                                                                  | `ZipError`             |

`Yaml.decode` and `Toml.decode` work the same way, so one schema can read a config file in any of the three.

Name the columns of a CSV file once, and work with typed rows:

```ts
import { Csv } from "cerojs/encoding";

const Orders = Csv.table({
  id: "Order",
  customer: "Customer name",
  note: Csv.optional("Note"),
}); // or Csv.table(["id", "customer"]) when the headers are good names
type Order = Csv.Infer<typeof Orders>;

Orders.encode(orders); // Result<string, NotWritable>, with the header
Orders.decode(text); // Result<Order[], CsvError>

// Files of any size: Stream<Order, Utf8Error | CsvError>
Orders.read(request.body).chunks(100).forEach(save);
return new Response(Orders.write(rows).toReadable());
```

Columns are found by header, in any order. Cells are text: convert and check them with `Schema`. For files that people open in Excel, pass `{ excel: true }`, which keeps accents right and stops text from running as a formula.

Checksums for catching accidental corruption, and `gzip`/`deflate`/`deflate-raw` through the platform `CompressionStream`, the same feature ZIP entries use:

```ts
import { Checksum, Compression } from "cerojs/encoding";

Checksum.crc32(bytes); // an unsigned 32-bit integer, as PNG, gzip and ZIP use
Checksum.fnv1a("empresa-42"); // for a shard or bucket number, not a hash table

const packed = yield* Compression.compress(bytes, "gzip");
await Compression.decompress(packed, "gzip"); // Ok(bytes), or CompressionError for corrupt input
```

Write a ZIP archive a file at a time, streaming content too large to hold in memory, and read one back from its central directory:

```ts
import { Stream } from "cerojs/stream";
import { Zip } from "cerojs/encoding";

const files = Stream.from(invoices).flatMap((invoice) => [
  { path: `${invoice.numero}.xml`, content: invoice.xml },
  { path: `${invoice.numero}.pdf`, content: invoice.pdf }, // a stream from R2
]);
return new Response(Zip.write(files).toReadable());

// Reads the central directory, not while the archive arrives. Nothing is unpacked yet.
const entries = Zip.read(bytes).getOrThrow();
for (const entry of entries) {
  const content = await entry.bytes(); // Result<Uint8Array, ZipError>: checks size and CRC-32
}
```

`Zip.read` refuses unsafe paths, encrypted or unsupported entries, and unpacks at most 32 MB per archive, counting every `bytes()` call. Change it with `Zip.read(bytes, { maxSize })`.

Write pixels as a PNG, without a canvas:

```ts
import { Png } from "cerojs/encoding";

yield* Png.encode({ width, height, data }); // RGBA, as in ImageData

// Up to 256 colors, with as few bits for each pixel as they need: 1 here
const palette = [
  [255, 255, 255, 255],
  [0, 0, 0, 255],
] as const;
yield* Png.encodeIndexed({ width, height, palette, pixels }); // pixels[y * width + x] is a position in palette
```

Pixels that do not fit the size are a `PngError`. On a laptop, `encode` took 230 ms for an image of 1920x1080, which counts as CPU time in Workers.

Describe an XML document once, and write it and read it with types:

```ts
import { Xml } from "cerojs/encoding";

const Order = Xml.document("order", {
  id: Xml.attribute(),
  customer: Xml.element({
    name: Xml.text(),
    email: Xml.optional(Xml.text()),
  }),
  line: Xml.list({
    sku: Xml.text(),
    total: Xml.text(),
  }),
});
type Order = Xml.Infer<typeof Order>;

const xml = Order.encode(order).flatMap((element) => element.canonical()); // NotWritable, XmlError
const read = Order.decode(text); // Result<Order, XmlError | SchemaError>
```

Elements come out in the order of the definition, and a misspelled or missing one does not compile. Every value is text: check formats and amounts with `Schema`. For signatures and one-off documents, build with `Xml.Element`.

## Utils

`cerojs/utils` has what JavaScript's own numbers, strings and arrays lack:

```ts
import { Num, Str } from "cerojs/utils";

Num.parseFixed("12.50", 2); // Ok(1250): amounts as whole cents
Num.formatFixed(1250, 2); // Ok("12.50")
Num.round(1.005, 2); // Ok(1.01)

Str.slugify("Crème brûlée!"); // "creme-brulee"
Str.snakeCase("parseHTTPServer"); // "parse_http_server"
Str.truncate("Hello, world", 8); // Ok("Hello, …")
```

| Module | Functions                                                                                                                                                                                                                                                                         |
| ------ | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `Num`  | `isInt`, `isFloat`, `isZero`, `isNonZero`, `isPositive`, `isNegative`, `isNotNegative`, `isNatural`, `isEven`, `isOdd`, `isBetween`, `isMultipleOf`, `isPrime`, `parse`, `parseInteger`, `parseFixed`, `formatFixed`, `zeroPad`, `round`, `roundToMultiple`, `floorToMultiple`, `ceilToMultiple`, `divide`, `divideRound`, `modulo`, `gcd`, `lcm`, `sqrt`, `pow`, `largestRemainderShares`, `compare`, `clamp`, `sum`, `sumBy`, `average`, `median` |
| `CheckDigit` | `luhn`, `isLuhn`, for cards and IMEIs, and `weighted`, for EAN, ISBN-10 and tax numbers |
| `Str`  | `words`, `capitalize`, `uncapitalize`, `camelCase`, `pascalCase`, `snakeCase`, `kebabCase`, `constantCase`, `slugify`, `isSlug`, `isDigits`, `lines`, `dedent`, `truncate`, `chunks`                                                                                              |
| `Arr`  | `zip`, `chunks`, `uniqueBy`, `partition`                                                                                                                                                                                                                                          |
| `Obj`  | `pick`, `omit`, `compact`, `equals`                                                                                                                                                                                                                                                        |

Reading, writing, rounding and dividing with `Num` return a `Result`. They fail with a `NumError` for text that is not a number, an argument that makes no sense, such as dividing by 0, and an answer that is too large. The predicates, `compare`, `clamp` and the totals return a plain value.

`Arr.chunks` fails with `InvalidSize`, and `Str.truncate` and `Str.chunks` with `InvalidLength`, for a size that makes no sense.

## State

`cerojs/state` is for values that change, and state told as a program.

| Module | Functions                                                  |
| ------ | ----------------------------------------------------------- |
| `Ref`  | `make`, then `get`, `set`, `update`, `subscribe` and `map` |
| `Fsm`  | `define`, then `bind`, `next`, `run` and `revive`          |

A `Ref` is a value that changes, and tells who is listening:

```ts
import { Ref } from "cerojs/state";

const cart = Ref.make({ items: 0, note: "" });
const items = cart.map((cart) => cart.items); // follows only its part

const stop = items.subscribe((n) => console.log(n)); // logs 0 now
cart.update((cart) => ({ ...cart, items: 2 })); // logs 2
cart.update((cart) => ({ ...cart, note: "gift" })); // logs nothing

// React: useValue(items), from cerojs/state/ref/react
```

It is a Svelte store as it is: `$items`. Values are compared with `Object.is`, so replace objects instead of changing them, or pass your own `equals`. On Workers, a `Ref` at module level is shared by the requests of an isolate and lost with it: keep what must last in a Durable Object.

An `Fsm` is a program told as its states. Each state is a `TaggedClass` with its own data. Its row has a move for each event it accepts, and `run`, what the program does while it is there:

```ts
import { Result, TaggedClass, TaggedError } from "cerojs";
import { Fsm } from "cerojs/state";

class Pending extends TaggedClass("Pending")<{ id: string; total: number }> {}
class Paid extends TaggedClass("Paid")<{ id: string; reference: string }> {}
class Fulfilled extends TaggedClass("Fulfilled")<{ id: string }> {}
class NeedsReview extends TaggedClass("NeedsReview")<{ id: string; reference: string }> {}
class Expired extends TaggedClass("Expired") {}
class AmountMismatch extends TaggedError("AmountMismatch")<{ expected: number }> {}

type Payment = { amount: number; reference: string };
type Fulfill = (id: string, signal: AbortSignal) => Promise<boolean>;

const checkout = (fulfill: Fulfill) =>
  Fsm.define([Pending, Paid, Fulfilled, NeedsReview, Expired], {
    Pending: {
      confirm: ({ id, total }, { amount, reference }: Payment) =>
        amount === total
          ? Paid.make({ id, reference })
          : AmountMismatch.fail({ expected: total }),
      expire: Expired, // a state without data: the class is enough
    },
    Paid: {
      run: async ({ id, reference }, signal) =>
        (await fulfill(id, signal)) ? Fulfilled.make({ id }) : NeedsReview.make({ id, reference }),
    },
  });
```

`send` takes its events and payloads from the moves, so give each payload a type. A state without a row accepts only the moves under `"*"`. What a `run` needs is an argument of the function around the machine.

An event the state does not accept is a `TransitionError`. Moves under `"*"` work from every state that has none of its own for that event. A move only decides: side effects go in `run`, which returns the state that follows, or nothing to stay. If the state changes first, `signal` aborts and the result is dropped.

`bind` keeps the state in a store, which is anything with a `get` and a `set` that are not async. In a page that is a `Ref`. On the server it is the storage of a Durable Object with SQLite:

```ts
const machine = checkout(fulfill);
const live = machine.bind({
  get: () => ctx.storage.kv.get("checkout") ?? Pending.make({ id, total: 500 }),
  set: (state) => ctx.storage.kv.put("checkout", state),
  delete: () => ctx.storage.kv.delete("checkout"), // optional, for live.delete()
});

live.send("confirm", payment); // Ok(Paid): it is saved, and its run has started
yield * live.settled(); // Fulfilled or NeedsReview, or a RunFailed
```

A Durable Object can stop in the middle of a `run`. The state is saved and the work is lost, and `bind` does not start it again. Finish it in an alarm. `getOrThrow` makes a failure reject, and then the platform tries the alarm again:

```ts
async alarm() {
  this.live.resume().getOrThrow();
  (await this.live.settled()).getOrThrow();
}
```

So the same `run` can happen twice: use an idempotency key for what must happen once, such as a charge. There are no timers either: a deadline is an alarm that sends an event.

With an async database, do each step yourself. Write only if the row still has the state you read:

```ts
const paid = yield * machine.next(row, "confirm", payment); // save it
const after = yield * machine.run(paid); // the state that follows: save it too
```

Storage gives back plain data, and the machine makes the state from it without checking the fields. To do only that, there is `machine.revive(row)`. What can go wrong is in the `Result`:

| Error             | When                                                      | From                                      |
| ----------------- | --------------------------------------------------------- | ----------------------------------------- |
| `TransitionError` | The state does not accept the event                       | `send`, `next`                            |
| `UnknownState`    | Nothing is saved, or a state whose class you removed      | `send`, `resume`, `next`, `run`, `revive` |
| `StoreError`      | The store threw, such as storage that is full             | `send`, `resume`, `settled`, `delete`     |
| `RunFailed`       | A `run` threw. The state stays, so `resume` can try again | `settled`, `run`                          |

A `Ref` always works, so a machine on one has no `StoreError`, and `UnknownState` only in `next`, `run` and `revive`. Nothing is deleted on its own: a webhook that arrives twice still has to find its checkout.

## Browser

`cerojs/browser` is for the page, one import for each thing. `stored` is a `Ref` that is saved in `localStorage` and follows the other tabs:

```ts
import { copy } from "cerojs/browser/clipboard";
import { stored } from "cerojs/browser/storage";

const theme = stored<"light" | "dark">("app:theme", "light");
theme.set("dark"); // saved

const draft = stored("app:draft", "", { session: true }); // sessionStorage: this tab, until it is closed

(await copy(link)).match({
  Ok: () => show("Copied"),
  ClipboardError: () => show("Copy it by hand"), // refused, or a page without HTTPS
});
```

Add `/react` or `/vue` for the hook:

```tsx
import { useCopy } from "cerojs/browser/clipboard/react";
import { useStored } from "cerojs/browser/storage/react";
import { useValue } from "cerojs/state/ref/react";

const [theme, setTheme] = useStored<"light" | "dark">("app:theme", "light"); // in Vue, a ref for v-model
const { copied, copy } = useCopy(); // `copied` is true for 2 seconds
const count = useValue(items); // follows any Ref

<button onClick={() => copy(link)}>{copied ? "Copied" : "Copy"}</button>;
```

They match the page a server rendered: `initial` first, and the saved value right after. Svelte needs none, since a `Ref` is a store: `$theme`, and `copier()` for the button.

The same key gives the same `Ref`, so you can call `stored` inside a component. When the browser blocks storage or it is full, the value lasts as long as the page. Values are saved as JSON and nothing checks them, so change the key when their shape changes.

The camera, the location and the permissions have the same layout: a plain version, and hooks in `/react` and `/vue`.

```tsx
import { useCamera } from "cerojs/browser/camera/react";
import { usePermission } from "cerojs/browser/permissions/react";

function Scanner() {
  const allowed = usePermission("camera"); // "granted", "denied" or "prompt", without asking
  const { video, status, torch, error, start, setTorch } = useCamera(); // stops with the component

  return (
    <>
      <video ref={video} />
      {status === "off" && <button onClick={() => start()}>Scan</button>}
      {torch !== undefined && <button onClick={() => setTorch(!torch)}>Torch</button>}
      {allowed === "denied" && <p>Allow the camera in the settings of your browser</p>}
      {error && <p>{error.message}</p>}
    </>
  );
}
```

```ts
import { locate } from "cerojs/browser/geolocation";

(await locate({ enableHighAccuracy: true })).match({
  Ok: ({ coords }) => showNearby(coords.latitude, coords.longitude),
  LocationDenied: () => askForTheCity(),
  LocationUnavailable: () => askForTheCity(),
  LocationTimeout: () => show("Try again near a window"), // after 10 seconds, unless you set `timeout`
});
```

| Import from `cerojs/browser/` | Has                                                                                                                    | Hook             |
| ----------------------------- | ---------------------------------------------------------------------------------------------------------------------- | ---------------- |
| `camera`                      | `camera()`, with `start`, `stop`, `setTorch` and `state`, `devices()`, and `frames(video)` for its [pixels](#reading-codes) | `useCamera`      |
| `geolocation`                 | `locate`, and `watch` to follow the device                                                                             | `useGeolocation` |
| `permissions`                 | `query`, and `watch` to follow the settings                                                                            | `usePermission`  |
| `vibration`                   | `vibrate("success")`, or `"tap"`, `"warning"`, `"error"`, or your own times                                            | None needed      |
| `download`                    | `download(name, content)`, for text, bytes, a `Blob` or a `Stream`                                                     | None needed      |
| `share`                       | `share({ title, text, url, files })`                                                                                   | None needed      |

The camera comes back by itself after the user locks the phone or changes to another app. On iPhones the picture can stay black then, so it attaches the stream again, and opens the camera anew only if no picture arrives. It keeps the camera while the page is hidden, because Safari forgets the permission about a minute after a page lets it go. Call `stop` when you are done with it.

Safari asks again after a refusal only if `start` is called from a tap, so show a button:

```ts
(await start()).match({
  Ok: () => {},
  CameraDenied: () => show("Allow the camera and try again"),
  CameraBlocked: () => show("Close the app and open it again"), // refused without asking, a bug of iPhones
  CameraNotFound: () => show("There is no camera"),
  CameraUnavailable: () => show("Close the other app that uses the camera"),
});
```

`vibrate` does nothing where nothing can vibrate, so call it without asking first. Android does the whole pattern, and iPhones from iOS 18 give a tap for each time on.

Hand over a file the page has, and save it where there is no menu to share, as on most computers:

```ts
import { download } from "cerojs/browser/download";
import { share } from "cerojs/browser/share";

(await share({ title: "Invoice 123", files: [file] })).match({
  Ok: () => {},
  ShareCancelled: () => {},
  ShareUnavailable: () => download(file.name, file),
});

await download("invoices.zip", Zip.write(files)); // a Stream is read first: ZipError, DownloadUnavailable
```

Call `share` from a click with the file ready, since some browsers refuse after a wait.

`torch` is `undefined` when the camera has none. The browser asks the user the first time you use the camera or the location, so do it when they press something. Both need HTTPS or localhost.

## Streams

`cerojs/stream` works through data that arrives over time or does not fit in memory:

```ts
import { Stream } from "cerojs/stream";

// An import: line by line, saved in batches of 100
const result = await Stream.from(request.body)
  .decodeText()
  .lines()
  .map((line) => Json.decode(Row, line))
  .chunks(100)
  .forEach((rows) => save(rows)); // Result<void, ReadError | Utf8Error | JsonError | SchemaError | SaveError>

// Many requests, six at a time, in order
const users = await Stream.from(ids)
  .map((id) => getUser(id), { concurrency: 6 })
  .toArray();

// An export, sent as it is made
return new Response(
  Stream.from(rows)
    .map((row) => toLine(row))
    .encodeText()
    .toReadable(),
);
```

| To          | Use                                                                                     |
| ----------- | --------------------------------------------------------------------------------------- |
| Start       | `Stream.from`, `Stream.merge`                                                           |
| Change      | `map`, `filter`, `flatMap`, `tap`, `take`, `drop`, `chunks`, `scan`, `zip`, `enumerate` |
| Handle text | `decodeText`, `lines`, `encodeText`                                                     |
| Read        | `toArray`, `forEach`, `reduce`, `first`, `partitionResults`, `toReadable`, `for await`  |

The first failure ends a stream and closes its source. A body that breaks halfway, as when the connection is lost, is a `ReadError`. A count that makes no sense, such as `take(-1)`, is an `InvalidCount`, which the type shows only when the number is not a literal. To keep going and collect every error, use `partitionResults`.

## Crypto

`cerojs/crypto` hashes, signs, encrypts and makes ids with the platform's Web Crypto:

```ts
import { Aead, Hash, KeyFormat, SecureRandom, Signature } from "cerojs/crypto";

const id = SecureRandom.uuidV7(); // sorts by time
const apiKey = `sk_${SecureRandom.text()}`; // 130 random bits
const digest = yield* Hash.digest(bytes); // SHA-256, as a Uint8Array. Also takes text

// Encrypt what you store. `additionalData` ties it to its owner
const key = yield* Aead.generateKey(); // or Aead.key(bytes), for one you keep in a secret
const sealed = yield* Aead.encrypt("a refresh token", key, { additionalData: userId });
const opened = yield* Aead.decrypt(sealed, key, { additionalData: userId }); // DecryptionFailed

// Sign with a key from somewhere else
const sign = Result.fn("sign")(async function* (xml: string) {
  const algorithm = { name: "RSASSA-PKCS1-v1_5", hash: "SHA-256" };
  const key = yield* KeyFormat.decode(env.PRIVATE_KEY, "pem", { algorithm, usages: ["sign"] }); // InvalidKey
  return yield* Signature.sign(xml, key);
});
```

| Module         | Functions                                                                  | Error, besides `CryptoError`     |
| -------------- | -------------------------------------------------------------------------- | -------------------------------- |
| `Hash`         | `digest`, `sha1`                                                           |                                  |
| `Sha3`         | `digest`, by [noble](https://github.com/paulmillr/noble-hashes) on Workers |                                  |
| `Mac`          | `generateKey`, `key`, `sign`, `verify`                                     | `InvalidKey`                     |
| `Signature`    | `generateKey`, `sign`, `verify`                                            |                                  |
| `Aead`         | `generateKey`, `key`, `encrypt`, `decrypt`                                 | `InvalidKey`, `DecryptionFailed` |
| `ChaCha20`     | `generateKey`, `key`, `encrypt`, `decrypt`                                 | `InvalidKey`, `DecryptionFailed` |
| `Cipher`       | `generateKey`, `encrypt`, `decrypt`                                        | `DecryptionFailed`               |
| `Kdf`          | `hkdf`, `pbkdf2`                                                           |                                  |
| `KeyFormat`    | `encode`, `decode`                                                         | `InvalidKey`                     |
| `KeyAgreement` | `generateKey`, `derive`                                                    | `InvalidKey`                     |
| `KeyWrap`      | `generateKey`, `generateKeyPair`, `wrap`, `unwrap`                         | `UnwrapFailed`                   |
| `SecureRandom` | `text`, `randomBytes`, `intBetween`, `shuffle`, `uuidV4`, `uuidV7`, `ulid` |                                  |
| `WebCrypto`    | `get`                                                                      |                                  |

ECDSA and ECDH take a `curve`, `P-256` by default. `KeyFormat` reads PEM, also the older `RSA PRIVATE KEY`, DER and JWK.

What can fail returns a `Result`. A key for another algorithm, a length that makes no sense and a platform without Web Crypto are a `CryptoError`. `verify` of `Mac` and `Signature` gives a plain boolean, and `false` for those too: a `Result` is an object, so an `if` would always let it through. On Workers, `Kdf.pbkdf2` may refuse more than 100,000 iterations: try it deployed, since Miniflare does not apply the limit.

### Certificates

`cerojs/crypto/x509` reads certificates, in PEM or DER:

```ts
import { X509 } from "cerojs/crypto/x509";

X509.parse(pem).match({
  Ok: (cert) => {
    cert.subject; // "CN=Ada,O=Example,C=EC"
    cert.subjectAltName; // [{ type: "dns", value: "example.com" }]
    return cert.canSign && cert.notAfter > Date.now() / 1000;
  },
  InvalidCertificate: (e) => e.message,
});
```

`parse` tells you what a certificate says, and anyone can write one with any name in it. `verify` tells you whether another certificate issued it:

```ts
const issued = await X509.verify(cert, ca); // Result<boolean, UnsupportedAlgorithm | CryptoError>
```

It checks the name of the issuer, that it is a CA allowed to sign certificates, and the signature. Trusting that issuer is up to you, and so are the dates and whether it was revoked. Signatures with SHA-1 can be forged, so they are an `UnsupportedAlgorithm` unless you pass `allowSha1`.

`parse` runs the same code on every platform. From Node 26.14 on, `X509.parse(pem, { native: true })` reads the fields with `X509Certificate` instead, with the same result: ours was faster when we measured it, but you can compare.

### `.p12` files

`cerojs/crypto/pkcs12` opens `.p12` and `.pfx` files, new and old:

```ts
import { Pkcs12 } from "cerojs/crypto/pkcs12";

const opened = await Pkcs12.parse(bytes, password);

opened.match({
  Ok: ({ keys, certificates }) => {
    keys[0]?.pkcs8; // for KeyFormat.decode. Clear it with fill(0) when you are done
    keys[0]?.publicKey; // for RSA, to compare with the publicKey of X509.parse
    certificates[0]?.der; // for X509.parse
  },
  WrongPassword: () => "Wrong password, or a damaged file",
  InvalidPkcs12: (e) => e.message,
  UnsupportedAlgorithm: (e) => e.oid,
  CryptoError: (e) => e.message,
});
```

It gives everything in the file, and choosing the key is up to you. The password is checked before anything is read or decrypted, and a file can ask for a limited number of iterations. Workers may allow fewer, and then you get an `UnsupportedAlgorithm`.

### Tokens

`cerojs/crypto/jose` verifies the tokens (JWT) that another service issued, such as Better Auth, Google, Auth0 or Cloudflare Access:

```ts
import { Jwks, Jwt } from "cerojs/crypto/jose";

// Once, outside of the request. The keys are loaded with the first token
const keys = Jwks.remote("https://app.example.com/api/auth/jwks");

const claims = await Jwt.verify(token, keys, {
  schema: z.object({ sub: z.string(), email: z.string() }),
  issuer: "https://app.example.com",
  audience: "https://api.example.com",
});

return claims.match({
  Ok: ({ sub }) => Response.json({ sub }),
  JwksError: () => new Response(null, { status: 503 }), // the keys could not be loaded
  Unknown: () => new Response(null, { status: 401 }), // InvalidToken, TokenExpired, SchemaError
});
```

The key decides the algorithm, never the token, and a token without an expiry is refused. With keys you already have, use `Jwks.local(jwks)` or pass a `CryptoKey`. It does not issue tokens: that is the job of what logs your users in.

For one key, `Jwk` reads a public key from its JWK for an algorithm, writes a public key back out, and gives its RFC 7638 thumbprint, which works as a `kid`:

```ts
import { Jwk } from "cerojs/crypto/jose";

const key = yield* Jwk.importPublic(PINNED_JWK, "ES256"); // InvalidJwk
const kid = yield* Jwk.thumbprint(PINNED_JWK);
```

## HTTP

`cerojs/http` is `fetch` with errors as values, a timeout and retries:

```ts
import { Http } from "cerojs/http";
import * as v from "valibot";

const User = v.object({ id: v.number(), name: v.string() });

const user = await Http.get(`${api}/users/${id}`, {
  timeoutMs: 5_000, // everything, also reading the body
  retry: { times: 3 },
}).json(User);

user.match({
  Ok: (user) => Response.json(user),
  StatusError: (e) => new Response(null, { status: e.status === 404 ? 404 : 502 }),
  Unknown: () => new Response(null, { status: 502 }), // FetchError, TimeoutError, JsonError...
});

await Http.post(`${api}/orders`, { json: order }); // Result<Response, ...>
```

There is `get`, `head`, `post`, `put`, `patch` and `delete`. Await a call to get the native `Response`, or end it with `json(schema)`, `text()` or `bytes()`. A schema is any Standard Schema: Valibot here, and Zod or ArkType work the same. The rest are the options of `fetch`.

A status other than 2xx is a `StatusError`, with the unread `response`. Pass `anyStatus: true` to get it as a success. Retries follow `Retry-After`, and a `post` or `patch` needs an `Idempotency-Key` header to use them, since it can arrive twice.

For an API you call from more than one place, name its endpoints once with `HttpClient` and call them as functions:

```ts
import { HttpClient } from "cerojs/http";
import * as v from "valibot";

// What the API gives back, and what it takes
const User = v.object({ id: v.number(), name: v.string() });
const NewUser = v.object({ name: v.pipe(v.string(), v.minLength(1)) });

const api = HttpClient.make("https://api.example.com/v1", {
  auth: { type: "bearer", token: () => getToken() }, // asked again on each try
  timeoutMs: 5_000,
  retry: { times: 3 },
  routes: {
    getUser: HttpClient.get("/users/{id}", { output: User }),
    listUsers: HttpClient.get("/users", { output: v.array(User) }),
    createUser: HttpClient.post("/users", { input: NewUser, output: User }),
    removeUser: HttpClient.delete("/users/{id}"), // without output, the Response
  },
});

await api.getUser({ params: { id: 1 } }); // Result<User, ...>
await api.listUsers({ query: { page: 2, tag: ["a", "b"] } });
await api.createUser({ json: { name: "Ada" } }); // InvalidInput if NewUser refuses it
```

`input` is the schema of the `json` you send, and `output` the schema of the JSON that comes back. They also give both their types. Without `input`, a call takes any `json` or `body`.

Options go from the client to the route to the call, and the last one wins. `headers` and `query` are joined by name. The `retry` of the client skips a `post` or `patch` without an `Idempotency-Key`. For an answer that is not JSON, `output` can be a function: it gets the `Response` with any status, and returns a `Result`.

To stop a request, pass the `signal` of an `AbortController`. It also stops the retries and reading the body, and gives an `AbortError`. `Http` takes one too. On the client it stops every call, also the later ones:

```ts
const controller = new AbortController();
const user = api.getUser({ params: { id: 1 }, signal: controller.signal });
controller.abort();

(await user).match({ Ok: show, AbortError: () => {}, Unknown: showError });
```

`HttpStatus` has the codes by name: `HttpStatus.Conflict`.

To read a request you receive you need nothing new. For JSON:

```ts
Json.decode(Order, await request.text()); // Result<Order, JsonError | SchemaError>
```

Forms are the platform's `FormData`. Send one with `Http.post(url, { body: form })`, and read one with `Schema`:

```ts
import { Result, Schema, TaggedError } from "cerojs";
import * as z from "zod";

const Upload = z.object({
  title: z.string(),
  file: z.instanceof(File),
  tags: z.array(z.string()),
});

class BadForm extends TaggedError("BadForm")<{ cause: unknown }> {}

const readUpload = Result.fn("readUpload")(async function* (request: Request) {
  // It throws when the body is not a form, which is up to the client
  const form = yield* Result.try(
    () => request.formData(),
    (cause) => BadForm.make({ cause }),
  );
  // `fromEntries` keeps the last value of a repeated field, so read those with `getAll`
  return yield* Schema.parse(Upload, { ...Object.fromEntries(form), tags: form.getAll("tags") });
}); // (request: Request) => AsyncResult<{ title, file, tags }, BadForm | SchemaError>
```

## Network

`cerojs/net` has IP addresses and networks, host names, DNS, and a check for URLs that your server is asked to call, such as webhooks:

```ts
import { Host, Ip, Url } from "cerojs/net";

Url.parsePublic(input).match({
  Ok: (url) => save(url.href), // https, a public name, no port, user or password
  UrlError: (e) => reject(e.message),
  NotPublicUrl: (e) => reject(MESSAGES[e.reason]), // "scheme" | "credentials" | "port" | "ip" | "internal-name"
});

const ip = Ip.parse(request.headers.get("cf-connecting-ip") ?? "").getOrThrow();
Ip.isPublic(ip); // false for 10.0.0.1, 169.254.169.254, ::1, ::ffff:127.0.0.1...

const office = Ip.parseNetwork("203.0.113.0/24").getOrThrow();
Ip.contains(office, ip);

// An IPv6 client usually has a whole /64, so limit by network
const key = yield* Ip.network(ip, ip.version === 6 ? 64 : 32).map(Ip.formatNetwork);

Host.parseHostPort("[2001:db8::1]:443"); // Result<HostPort, HostError | PortError>
```

`parsePublic` only looks at the text. A public name can point to a private address, and a redirect can lead anywhere, so send with `redirect: "manual"`.

For DNS, choose who asks: `cerojs/net/dns/doh` goes over HTTPS and only needs `fetch`, and `cerojs/net/dns/node` takes `node:dns/promises`.

```ts
import { AddressResolver, Dns, Host } from "cerojs/net";
import { resolver } from "cerojs/net/dns/doh";

const dns = resolver({ retry: { times: 2 } }); // Cloudflare, or the `url` of another server
const name = Host.parseDomain("example.com").getOrThrow();

(await dns.resolve(name, "TXT")).match({
  Ok: (records) => records.map((record) => record.chunks.join("")),
  DnsNotFound: () => [], // the name does not exist, or has no TXT
  DnsError: (e) => retryLater(e.temporary),
});

await Dns.lookup(dns, name); // Result<Ip.Address[], ...>, IPv4 and IPv6
await AddressResolver.resolve(dns, "example.com:443"); // Result<{ address, port }[], ...>
```

| Module            | Functions                                                                                                                                    |
| ----------------- | -------------------------------------------------------------------------------------------------------------------------------------------- |
| `Ip`              | `parse`, `format`, `fromBytes`, `equals`, `isPublic`, `network`, `parseNetwork`, `formatNetwork`, `contains`, `fromMaskBytes`, `toMaskBytes` |
| `IpInterface`     | `make`, `parse`, `format`, `network`, for an address with its prefix: `192.0.2.5/24`                                                         |
| `Host`            | `parse`, `format`, `parseDomain`, `toFullyQualified`, `toRelative`, `parsePort`, `withPort`, `parseHostPort`, `formatHostPort`               |
| `Url`             | `parsePublic`                                                                                                                                |
| `Dns`             | `lookup`, `reverse`, `reverseName`, and the type `Resolver`                                                                                  |
| `AddressResolver` | `resolve`                                                                                                                                    |

## QR codes

`cerojs/qr` writes QR codes, and draws them as SVG, PNG or text for a terminal:

```ts
import { Qr, png, svg } from "cerojs/qr";

const qr = yield * Qr.encode("https://example.com", { recovery: "Q" }); // QrTooLong, InvalidRecovery
yield * qr.render(svg({ size: 200 })); // string, escaped
yield * qr.render(png({ scale: 8 })); // Uint8Array, for emails that block SVG

const brand = svg({ dots: "round", corners: { shape: "round", color: "#c00" } });
```

An app ships only the renderers it uses: `svg`, `png` or `terminal`. They give an `InvalidDrawing` for options that they cannot draw, such as a negative margin or a PNG with a side of more than 16,384 pixels. For another output, such as a canvas or a PDF, write your own `Renderer`: an object with a `render(drawing)` method, which gets the modules as plain data and can return anything.

To read them, see [reading codes](#reading-codes).

## Barcodes

`cerojs/barcode` does the same, [reading](#reading-codes) included, for `Code128`, `Ean13`, `Ean8` and `UpcA`, with renderers of its own:

```ts
import { Ean13, svg } from "cerojs/barcode";

const product = yield * Ean13.encode("400638133393"); // InvalidBarcode, WrongCheckDigit
product.text; // "4006381333931", with its check digit
yield * product.render(svg({ barHeight: 40, showText: false })); // InvalidDrawing
```

## Reading codes

`cerojs/qr` and `cerojs/barcode` also read codes from pixels, such as those of a canvas:

```ts
import { qrReader } from "cerojs/qr";

const reader = yield * qrReader(); // ReaderUnavailable
const image = context.getImageData(0, 0, width, height);
const text = yield * reader.read(image); // CodeNotFound, ImageTooLarge, InvalidImage

reader.read(photo, { effort: Infinity }); // for a photo, where there is no next frame
```

`cerojs/barcode` has `ean13Reader`, `ean8Reader`, `upcAReader` and `code128Reader`, which work the same way. An app ships only the ones it uses. They take images of up to 4,096 pixels each side. Barcodes can be upside down but not sideways, and dark on light. It does not decode JPEG or PNG: in a browser, draw the image on a canvas.

With a camera, `frames` gives the pixels of a video while it plays:

```ts
import { camera, frames } from "cerojs/browser/camera";

const back = camera();
const stop = new AbortController();
yield * back.start(video);

for await (const image of frames(video, {
  signal: stop.signal,
  perSecond: 8,
  region: "center",
  maxSide: 400,
})) {
  const code = image.flatMap((image) => reader.read(image)); // image: Result<ImageData, FramesError>
  if (code.ok) onScan(code.value); // again for each picture while the code is in view
}
```

It takes the next picture when you ask for it, so slow work skips some instead of piling them up. It waits while the page is hidden, and `signal` ends it.

The readers are WebAssembly. Cloudflare Workers only take it compiled, so import it and pass it:

```ts
import module from "cerojs/qr/reader.wasm"; // or cerojs/barcode/ean.wasm, cerojs/barcode/code128.wasm

const reader = yield * qrReader({ module });
```

A page with a content security policy needs `wasm-unsafe-eval`.

## Idempotency

`Idempotent` in `cerojs/utils` makes a key from the parts of an operation, so a retry gets the same key as the first try:

```ts
import { Idempotent } from "cerojs/utils";

const key = yield* Idempotent.key({ userId, method: request.method, path: url.pathname, body });
```

Field order does not matter. The seed is sorted JSON, hashed with SHA-256, in hex. Leave out what changes between attempts: timestamps, request ids, nonces. Keep what tells operations apart. The key does nothing without a store that inserts it atomically and rejects the second run. What JSON would lose, such as a `Map`, a `FormData`, an instance of a class or `NaN`, is an `IdempotentError`, because two different ones would get the same key.

## Webhooks

`cerojs/webhook` signs the webhooks you send and checks the ones you receive, in the format of [Standard Webhooks](https://github.com/standard-webhooks/standard-webhooks):

```ts
import { Webhook } from "cerojs/webhook";

const receive = Result.fn("receive")(async function* (request: Request) {
  // Pass the text as it arrived, not JSON that was parsed and written again
  const { id, body } = yield* Webhook.verify(
    await request.text(),
    request.headers,
    env.WEBHOOK_SECRET,
  ); // WebhookInvalid, InvalidKey
  return { id, order: yield* Json.decode(Order, body) };
});

const send = Result.fn("send")(async function* (event: { id: string }, url: URL) {
  const body = yield* Json.stringify(event);
  const headers = yield* Webhook.sign(body, { id: event.id, secret }); // sign again for each attempt
  return yield* Http.post(url, { body, headers, redirect: "manual", timeoutMs: 15_000 });
});
```

Both take several secrets, to replace one without losing webhooks. A sender repeats a webhook with the same `id`, so store the ids you handled. `WebhookInvalid` has a `reason`: `"headers"`, `"timestamp"` when it is more than 5 minutes from now, or `"signature"`. Only the symmetric scheme is supported, with `whsec_` secrets, and not `v2a`.

## Time

We did not write a time module. We are excited about `Temporal`, the new API for dates and times in JavaScript, and we would rather use it than invent our own. So `cerojs/time` is a polyfill, repackaged as it is.

```ts
import { Temporal } from "cerojs/time";

// What time is it in Tokyo?
Temporal.Now.zonedDateTimeISO("Asia/Tokyo").toPlainTime();

// A flight leaves Tokyo at 17:00 and takes 12 and a half hours. When does it land in Mexico City?
const departure = Temporal.ZonedDateTime.from("2026-03-10T17:00[Asia/Tokyo]");
const arrival = departure.add({ hours: 12, minutes: 30 }).withTimeZone("America/Mexico_City");
arrival.toString(); // "2026-03-10T14:30:00-06:00[America/Mexico_City]"

// How long is the trip, from one local time to the other?
departure.until(arrival).toString(); // "PT12H30M"
departure.until(arrival).total("minutes"); // 750

// Check in opens 24 hours before, and the traveler is still in Mexico City
const checkIn = departure.subtract({ hours: 24 }).withTimeZone("America/Mexico_City");
checkIn.toPlainDateTime().toString(); // "2026-03-09T02:00:00"

// When does the day of the arrival start in Mexico City, in UTC?
arrival.startOfDay().toInstant().toString(); // "2026-03-10T06:00:00Z"

// How many days from the arrival to the end of the month?
const landed = arrival.toPlainDate();
landed.until(landed.with({ day: landed.daysInMonth })).days; // 21

// `from` throws when it cannot read the text, so wrap it when a user typed it
Result.try(
  () => Temporal.PlainDate.from(text),
  (cause) => BadDate.make({ cause }),
);
```

The `Temporal` code is taken from [temporal-polyfill](https://github.com/fullcalendar/temporal-polyfill), by Adam Shaw. Read the full API on [MDN](https://developer.mozilla.org/en-US/docs/Web/JavaScript/Reference/Global_Objects/Temporal).

If your runtime already has `Temporal`, the import gives you that one. The polyfill still adds about 23 KB to your bundle, so skip the import where you can: Node 26 has `Temporal` built in, and Workers has it with a compatibility date of `2026-12-01` or later, or with the `temporal` flag. Node 22 and 24 need the import, and so do browsers, since Safari only got it in 27.3.

You can also keep the import and have your bundler leave the polyfill out:

```ts
// vite.config.ts
import { defaultClientConditions, defineConfig } from "vite";

export default defineConfig({
  resolve: { conditions: ["temporal", ...defaultClientConditions] },
}); // esbuild: conditions: ["temporal"]
```

## Logging

`cerojs/logging` writes structured logs, hides secrets and never throws. Make one logger, and import it where you log:

```ts
// log.ts
import { AsyncLocalStorage } from "node:async_hooks"; // on Workers: the nodejs_als or nodejs_compat flag
import { Logger } from "cerojs/logging";

export const request = new AsyncLocalStorage<{ requestId: string }>();
export const log = Logger.make({
  fields: { service: "billing" },
  context: () => request.getStore(), // on every line logged inside request.run({ requestId }, ...)
  redact: [/password/i, /token/i, "authorization"], // by key, at any depth
});

// anywhere else
log.child("http").warn("request", { status: 401 });
// { timestamp, level: "warn", category: ["http"], message: "request", service: "billing", requestId, status: 401 }

(await findUser("2")).tapError(log.failure("Lookup failed")); // logs the error, keeps the result
```

Lines go to the console unless you say otherwise. A `Sink` is somewhere else to write them. Use one or many, each with its own `level`:

```ts
import * as Sentry from "@sentry/cloudflare";
import { waitUntil } from "cloudflare:workers";
import { Logger, Sink } from "cerojs/logging";
import { sink as sentry } from "cerojs/logging/sink/sentry";

const webhook: Sink = {
  level: "fatal",
  write: (record) => fetch(url, { method: "POST", body: JSON.stringify(record) }),
};

export const log = Logger.make({
  sink: [Sink.console(), sentry(Sentry), webhook],
  waitUntil, // finish sending after the response
});
```

| Sink                              | Import from                  | Writes                                                                                                                                                            |
| --------------------------------- | ---------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `Sink.console({ format })`        | `cerojs/logging`             | The default. `"object"`, which Workers Logs indexes by field, `"json"` for hosts that read text, `"pretty"` for your terminal, or your own function               |
| `sink(Sentry)`                    | `cerojs/logging/sink/sentry` | An issue for each `error` and `fatal`, as an exception when a field has an error                                                                                  |
| `sink({ url, headers, service })` | `cerojs/logging/sink/otlp`   | OpenTelemetry logs, to a collector or any service that takes OTLP over HTTP. No SDK needed. CloudWatch, Grafana Cloud, Honeycomb and others have such an endpoint |

On Workers, `Sink.console()` also feeds [Workers Issues](https://developers.cloudflare.com/workers/observability/issues/), which groups errors without an SDK. Turn it on, and pass the error as a field:

```jsonc
// wrangler.jsonc
"observability": { "enabled": true, "issues": { "enabled": true } }
```

```ts
log.error("Could not load catalog", { error });
```

The OTLP sink tries again up to 3 times. If the collector took the logs and only its answer was lost, they arrive twice. Pass `retry: { times: 0 }` to risk losing them instead.

To link logs to traces, tell the OTLP sink which span is active:

```ts
import { trace } from "@opentelemetry/api";
import { sink as otlp } from "cerojs/logging/sink/otlp";

otlp({ url, service: "billing", span: () => trace.getActiveSpan()?.spanContext() });
```

For Sentry you install the SDK and pass it in: cerojs does not depend on it. In a test, collect lines with `{ write: record => lines.push(record) }`.

An adapter makes a library write to your logger, with its level, its masking and its request id. Each library has its own import, and all of them export `logger`:

```ts
import { logger } from "cerojs/logging/adapter/better-auth";

betterAuth({ logger: logger(log.child("auth")) });
```

| Import from `cerojs/logging/adapter/` | Use                                                               |
| ------------------------------------- | ----------------------------------------------------------------- |
| `hono`, `koa`                         | `app.use(logger(log.child("http")))`                              |
| `drizzle`                             | `drizzle(env.DB, { logger: logger(log.child("db")) })`            |
| `kysely`                              | `new Kysely<Database>({ dialect, log: logger(log.child("db")) })` |
| `better-auth`                         | `betterAuth({ logger: logger(log.child("auth")) })`               |
| `effect`                              | `Logger.layer([logger(log, { Logger, References })])`             |

For Effect 4, pass your own `Logger` and `References`. Annotations become fields, and the failure of a cause goes to `error`:

```ts
import { Effect, Logger, References } from "effect";
import { logger } from "cerojs/logging/adapter/effect";

const Logging = Logger.layer([logger(log, { Logger, References })]);
program.pipe(Effect.provide(Logging));
```

For Hono and Koa it writes one line per request, with its `method`, `path`, `status`, `durationMs`, and the error of a 5xx. Add or remove some with `fields`:

```ts
import { logger } from "cerojs/logging/adapter/hono";
import { routePath } from "hono/route";

app.use(
  logger(log, {
    fields: (c: Context<Env>) => ({ route: routePath(c, -1), path: undefined, code: c.var.code }),
  }),
);
```

For Drizzle and Kysely it writes each query at `debug`. The values are left out, because they have no names and `redact` could not mask them. Pass `{ params: true }` to see them while you develop.

`redact` looks at keys, so it cannot find a secret inside a message or an error's text. Wrap those where they enter, or let a class choose what it shows:

```ts
import { Redacted } from "cerojs/logging";

const apiKey = Redacted.make(env.STRIPE_KEY, { label: "stripe" });
`${apiKey}`; // "[Redacted:stripe]", also in JSON and console.log
apiKey.reveal(); // the key

class User {
  constructor(
    readonly id: string,
    readonly email: string,
  ) {}
  [Redacted.toLog]() {
    return { id: this.id };
  }
}
```

## Testing

In tests, `cerojs/testing` gets the value or the error out, typed, or fails the test:

```ts
import { expectError, expectOk } from "cerojs/testing";

const user = await expectOk(findUser("1"));
expect(user.name).toBe("Ada");

const error = await expectError(findUser("2"), "NotFound");
expect(error.id).toBe(2);
```

## Size

What each import adds to your app, bundled with esbuild:

| Import                                                            | Minified and gzipped                                             |
| ----------------------------------------------------------------- | ---------------------------------------------------------------- |
| `Panic`                                                           | 0.4 KB                                                           |
| `Result`                                                          | 2.4 KB                                                           |
| `TaggedError` (includes `Result`)                                 | 2.4 KB                                                           |
| `TaggedClass`                                                     | 0.7 KB                                                           |
| `Service` (includes `Result`)                                     | 2.4 KB                                                           |
| `Result`, `Json` and `Schema`                                     | 2.9 KB                                                           |
| `Result` and `Xml`                                                | 6.6 KB                                                           |
| `Result` and `Stream`                                             | 3.9 KB                                                           |
| `Result` and `Csv` (includes `Stream`)                            | 5.7 KB                                                           |
| `Result` and `Toml`                                               | 6.4 KB                                                           |
| `Result` and `Yaml`                                               | 12.1 KB                                                          |
| `Result` and `Checksum`                                           | 3.1 KB                                                           |
| `Result` and `Compression`                                        | 4.5 KB                                                           |
| `Result` and `Zip` (includes `Checksum`, `Compression`, `Stream`) | 8.2 KB                                                           |
| `Png` (includes `Compression` and `Result`)                       | 5.7 KB                                                           |
| `Result` and `Http`                                               | 3.8 KB                                                           |
| `Result` and `HttpClient` (includes `Http`)                       | 5.2 KB                                                           |
| `Result` and `Ip`                                                 | 3.9 KB                                                           |
| `Result` and `Host` (includes part of `Ip`)                       | 3.6 KB                                                           |
| `Result` and `Url`                                                | 3.5 KB                                                           |
| `Result` and a DNS resolver                                       | 3.4 KB (`node`) or 5.5 KB (`doh`, includes `Http`)               |
| `Result` and one module of `cerojs/crypto`                        | 2.7 KB (`Hash`) to 8.0 KB (`ChaCha20`), or 15.8 KB for all       |
| `Result` and `X509`                                               | 10.6 KB                                                          |
| `Result` and `Pkcs12`                                             | 10.3 KB, or 16.6 KB with `X509`                                  |
| `Result` and `Jwt`                                                | 5.2 KB, or 7.1 KB with `Jwks`, which includes `Http`             |
| `Result` and `Webhook` (includes `Mac`)                           | 4.5 KB                                                           |
| `Result`, `Qr` and `svg`                                          | 8.2 KB, or 10.5 KB with `png` instead                            |
| `Result`, `Ean13` and `svg`                                       | 4.3 KB, or 7.9 KB for `Code128` and `png`                        |
| `Result` and `qrReader`                                           | 21.0 KB                                                          |
| `Result` and a reader of barcodes                                 | 7.5 KB, or 27.1 KB for all five readers                          |
| `Result` and `SecureRandom`                                       | 3.5 KB                                                           |
| `Ref`                                                             | 0.8 KB                                                           |
| `Result` and `Fsm`                                                | 3.4 KB                                                           |
| `stored` (includes `Ref`)                                         | 1.1 KB, or 1.3 KB with its hook                                  |
| `copy` (includes `Result`)                                        | 2.5 KB, or 3.0 KB with its hook                                  |
| `camera` (includes `Result`)                                      | 4.4 KB, or 4.6 KB with its hook                                  |
| `geolocation` (includes `Result`)                                 | 3.0 KB, or 3.1 KB with its hook                                  |
| `permissions` (includes `Result`)                                 | 2.9 KB, or 3.0 KB with its hook                                  |
| `vibrate`                                                         | 0.5 KB                                                           |
| `useValue` for a `Ref`                                            | 0.1 KB                                                           |
| `Temporal`                                                        | 0.5 KB, or 22.9 KB on runtimes without the `temporal` API        |
| `Logger` (includes `Sink.console`)                                | 2.7 KB                                                           |
| `Logger` and `Redacted`                                           | 2.8 KB                                                           |
| `Logger` and the Sentry sink                                      | 2.9 KB                                                           |
| `Logger` and the OTLP sink (includes `Http` and `Result`)         | 6.8 KB                                                           |
| `Logger` and one adapter                                          | 2.7 KB (`drizzle`, `kysely`, `better-auth`) to 3.0 KB (`effect`) |
| Everything, without `Temporal`                                    | 114 KB                                                           |

`test/size.test.ts` fails when one of these grows.
