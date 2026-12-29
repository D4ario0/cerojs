import { readFileSync } from "node:fs";
import { gzipSync } from "node:zlib";
import { expect, it } from "vite-plus/test";
import { bundle } from "./support/bundle.ts";

// Minified and gzipped bytes an app ships per import, bundled with esbuild as wrangler does. esbuild
// keeps a whole namespace (`Json`) when one of its functions is used. Raise a limit only on purpose.
it.each([
  ["Panic", "", "", 400],
  ["TaggedError", "", "", 2500],
  ["TaggedClass", "", "", 800],
  ["TaggedEnum", "", "", 3000],
  ["TaggedUnion", "", "", 2800],
  ["Result", "", "", 2500],
  ["Service", "", "", 2500],
  ["Result, Schema", "Json", "encoding", 3000],
  ["Result", "Utf8", "encoding", 2700],
  ["Result", "Hex", "encoding", 2950],
  ["Result", "Bytes", "encoding", 3100],
  ["Result", "Base64", "encoding", 3450],
  ["Result", "Toml", "encoding", 6550],
  ["Result", "Yaml", "encoding", 12350],
  ["Result", "Csv", "encoding", 6050],
  ["Result", "Xml", "encoding", 6750],
  ["Result", "Checksum", "encoding", 3200],
  ["Result", "Compression", "encoding", 4850],
  ["Result", "Zip", "encoding", 8850],
  ["Result", "Png", "encoding", 6150],
  ["Result", "Hash", "crypto", 2950],
  ["Result", "Sha3", "crypto", 6200],
  ["Result", "Mac", "crypto", 3300],
  ["Result", "Aead", "crypto", 3500],
  ["Result", "ChaCha20", "crypto", 8450],
  ["Result", "Cipher", "crypto", 3450],
  ["Result", "Kdf", "crypto", 3200],
  ["Result", "Signature", "crypto", 3500],
  ["Result", "KeyAgreement", "crypto", 3400],
  ["Result", "KeyFormat", "crypto", 4700],
  ["Result", "KeyWrap", "crypto", 3500],
  ["Result", "SecureRandom", "crypto", 3650],
  ["Result", "WebCrypto", "crypto", 2600],
  ["Result", "X509", "crypto/x509", 11000],
  ["Result", "Pkcs12", "crypto/pkcs12", 10800],
  ["Result", "Jwt", "crypto/jose", 5500],
  ["Result", "Jwt, Jwks", "crypto/jose", 7600],
  ["Result", "Jwk", "crypto/jose", 4100],
  ["Result", "Num", "utils", 4700],
  ["Result", "CheckDigit", "utils", 2900],
  ["Result", "Str", "utils", 3450],
  ["Result", "Arr", "utils", 2750],
  ["Result", "Obj", "utils", 3000],
  ["Panic", "Ref", "state", 850],
  ["Result", "Fsm", "state", 3650],
  ["Result", "Qr, svg", "qr", 8550],
  ["Result", "Qr, png", "qr", 11050],
  ["Result", "Ean13, svg", "barcode", 4550],
  ["Result", "Code128, png", "barcode", 8500],
  ["Result", "qrReader", "qr", 22000],
  ["Result", "ean13Reader", "barcode", 7850],
  ["Result", "code128Reader", "barcode", 7850],
  ["Panic", "stored", "browser/storage", 1200],
  ["Panic", "useStored", "browser/storage/react", 1300],
  ["Panic", "useStored", "browser/storage/vue", 1350],
  ["Result", "copy", "browser/clipboard", 2550],
  ["Result", "useCopy", "browser/clipboard/react", 3050],
  ["Result", "useCopy", "browser/clipboard/vue", 3050],
  ["Result", "camera", "browser/camera", 4700],
  ["Result", "frames", "browser/camera", 3400],
  ["Result", "useCamera", "browser/camera/react", 4900],
  ["Result", "useCamera", "browser/camera/vue", 4900],
  ["Result", "locate, watch", "browser/geolocation", 3300],
  ["Result", "useGeolocation", "browser/geolocation/react", 3300],
  ["Result", "useGeolocation", "browser/geolocation/vue", 3300],
  ["Result", "query, watch", "browser/permissions", 3150],
  ["Result", "usePermission", "browser/permissions/react", 3200],
  ["Result", "usePermission", "browser/permissions/vue", 3250],
  ["Panic", "vibrate", "browser/vibration", 950],
  ["Result", "download", "browser/download", 2750],
  ["Result", "share", "browser/share", 2650],
  ["Panic", "useValue", "state/ref/react", 500],
  ["Panic", "useValue", "state/ref/vue", 550],
  ["Result", "Ip", "net", 4150],
  ["Result", "IpInterface", "net", 3500],
  ["Result", "Host", "net", 3800],
  ["Result", "Url", "net", 3650],
  ["Result", "Dns", "net", 2900],
  ["Result", "AddressResolver", "net", 3950],
  ["Result", "resolver", "net/dns/doh", 5900],
  ["Result", "resolver", "net/dns/node", 3650],
  ["Result", "Stream", "stream", 4100],
  ["Result", "Http", "http", 4200],
  ["Result", "HttpClient", "http", 5450],
  ["Result", "Webhook", "webhook", 4750],
  ["Result", "Idempotent", "utils", 3100],
  ["Panic", "HttpStatus", "http", 800],
  ["Panic", "Temporal", "time", 24000],
  ["Panic", "Logger", "logging", 2800],
  ["Panic", "Redacted", "logging", 600],
  ["Panic", "Logger, Redacted", "logging", 2900],
  ["Panic", "Logger, Sink", "logging", 2800],
  ["Panic", "sink", "logging/sink/otlp", 5150],
  ["Panic", "sink", "logging/sink/sentry", 900],
  ["Panic", "logger", "logging/adapter/better-auth", 550],
  ["Panic", "logger", "logging/adapter/drizzle", 550],
  ["Panic", "logger", "logging/adapter/effect", 900],
  ["Panic", "logger", "logging/adapter/hono", 700],
  ["Panic", "logger", "logging/adapter/koa", 800],
  ["Panic", "logger", "logging/adapter/kysely", 600],
])("%s with %s from cerojs/%s stays under its limit", async (core, extra, area, limit) => {
  const entry = [
    `import { ${core} } from "cerojs";`,
    extra && `import { ${extra} } from "cerojs/${area}";`,
    `console.log(${core}${extra && `, ${extra}`});`,
  ].join("\n");
  expect(gzipSync(await bundle(entry, true)).length).toBeLessThanOrEqual(limit);
});

// The README and the introduction of the docs say how much all of it is. Without `Temporal`, and what is not for
// an app on a server: the hooks and the helpers for tests.
it("is as large as the README and the docs say", async () => {
  const read = (path: string) => readFileSync(new URL(path, import.meta.url), "utf8");
  const { exports } = JSON.parse(read("../package.json")) as { exports: object };
  const names = Object.keys(exports)
    .filter((path) => !/\.wasm$|^\.\/(time|testing)$|\/(react|vue)$/.test(path))
    .map((path) => `cerojs${path.slice(1)}`);
  const entry = [
    ...names.map((name, i) => `import * as m${i} from "${name}";`),
    `console.log(${names.map((_, i) => `m${i}`).join(", ")});`,
  ].join("\n");
  const measured = gzipSync(await bundle(entry, true)).length / 1024;

  for (const [file, claim] of [
    ["../../../README.md", /^\| Everything, without `Temporal` +\| (\d+) KB/m],
    ["../../../site/docs/content/docs/index.mdx", /the whole library is (\d+) KB/],
  ] as const) {
    const said = Number(claim.exec(read(file))?.[1]);
    expect(
      Math.abs(said - measured),
      `${file} says ${said} KB, and it is ${measured.toFixed(1)}`,
    ).toBeLessThanOrEqual(1);
  }
});
