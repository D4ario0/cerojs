import { betterAuth } from "better-auth";
import { memoryAdapter } from "better-auth/adapters/memory";
import { jwt } from "better-auth/plugins";
import * as jose from "jose";
import { afterEach, beforeEach, describe, expect, expectTypeOf, it, vi } from "vite-plus/test";
import * as z from "zod";
import type { Result, Schema } from "cerojs";
import type { CryptoError } from "cerojs/crypto";
import {
  Jwks,
  Jwt,
  type InvalidToken,
  type JwksError,
  type TokenExpired,
} from "cerojs/crypto/jose";
import { Base64 } from "cerojs/encoding";
import { expectError, expectOk } from "cerojs/testing";

const Claims = z.object({ sub: z.string() });
const issuer = "https://auth.example.com";
const audience = "https://api.example.com";
const options = { schema: Claims, issuer, audience };
const NOW = 1_800_000_000;

beforeEach(() => void vi.useFakeTimers({ now: NOW * 1000, toFake: ["Date"] }));
afterEach(() => void vi.useRealTimers());

const make = (claims: jose.JWTPayload = {}, header: Partial<jose.JWTHeaderParameters> = {}) =>
  new jose.SignJWT({
    sub: "ada",
    iss: issuer,
    aud: audience,
    exp: NOW + 60,
    ...claims,
  }).setProtectedHeader({ alg: "EdDSA", ...header });
const pair = (alg = "EdDSA") => jose.generateKeyPair(alg, { extractable: true });
const reason = async (result: PromiseLike<Result<unknown, any>>) => {
  const error = (await expectError(result)) as InvalidToken | TokenExpired;
  return error._tag === "InvalidToken" ? error.reason : error._tag;
};
const part = (value: unknown) =>
  Base64.encodeUrl(typeof value === "string" ? value : JSON.stringify(value));

describe("Jwt.verify", () => {
  it.each([
    "RS256",
    "RS384",
    "RS512",
    "PS256",
    "PS384",
    "PS512",
    "ES256",
    "ES384",
    "ES512",
    "EdDSA",
    "Ed25519",
  ])("reads what jose signs with %s, with a key or a set", async (alg) => {
    const { privateKey, publicKey } = await pair(alg);
    const token = await make({}, { alg, kid: "a" }).sign(privateKey);
    const jwk = await jose.exportJWK(publicKey);
    const other = await jose.exportJWK((await pair(alg)).publicKey);
    expect(await expectOk(Jwt.verify(token, publicKey, options))).toEqual({ sub: "ada" });
    expect(
      await expectOk(
        Jwt.verify(
          token,
          Jwks.local({
            keys: [
              { ...other, kid: "b" },
              { ...jwk, kid: "a" },
            ],
          }),
          options,
        ),
      ),
    ).toEqual({ sub: "ada" });
    expect(
      await reason(Jwt.verify(token, Jwks.local({ keys: [{ ...other, kid: "a" }] }), options)),
    ).toBe("signature");
    expect(await reason(Jwt.verify(token, (await pair(alg)).publicKey, options))).toBe("signature");
  });

  it.each([256, 384, 512])("reads HS%i, with a shared key", async (bits) => {
    const secret = crypto.getRandomValues(new Uint8Array(64));
    const key = await crypto.subtle.importKey(
      "raw",
      secret,
      { name: "HMAC", hash: `SHA-${bits}` },
      false,
      ["verify"],
    );
    expect(
      await expectOk(Jwt.verify(await make({}, { alg: `HS${bits}` }).sign(secret), key, options)),
    ).toEqual({ sub: "ada" });
  });

  it("has the types of the schema and of the key", async () => {
    const { publicKey } = await pair();
    type Failure<R> = Result.InferError<Awaited<R>>;
    const one = () => Jwt.verify("", publicKey, options);
    const set = () => Jwt.verify("", Jwks.local({ keys: [] }), options);
    const remote = () => Jwt.verify("", Jwks.remote(issuer), options);
    expectTypeOf<Result.InferValue<Awaited<ReturnType<typeof one>>>>().toEqualTypeOf<{
      sub: string;
    }>();
    expectTypeOf<Failure<ReturnType<typeof one>>>().toEqualTypeOf<
      InvalidToken | TokenExpired | Schema.SchemaError | CryptoError
    >();
    expectTypeOf<Failure<ReturnType<typeof set>>>().toEqualTypeOf<
      InvalidToken | TokenExpired | Schema.SchemaError | CryptoError | JwksError
    >();
    expectTypeOf<Failure<ReturnType<typeof remote>>>().toEqualTypeOf<
      InvalidToken | TokenExpired | Schema.SchemaError | CryptoError | JwksError
    >();
  });

  it("refuses a token that chooses its algorithm", async () => {
    const { privateKey, publicKey } = await pair("RS256");
    const claims = part({ sub: "ada", iss: issuer, aud: audience, exp: NOW + 60 });
    const jwk = await jose.exportJWK(publicKey);
    const sets = [publicKey, Jwks.local({ keys: [jwk] })];
    for (const alg of ["none", "None", "NONE", ""]) {
      for (const signature of ["", ".", ".AA"]) {
        for (const key of sets)
          expect(["algorithm", "malformed"]).toContain(
            await reason(Jwt.verify(`${part({ alg })}.${claims}${signature}`, key, options)),
          );
      }
    }
    // The public key used as the secret of an HMAC
    const spki = await jose.exportSPKI(publicKey);
    const forged = await make({}, { alg: "HS256" }).sign(new TextEncoder().encode(spki));
    expect(await reason(Jwt.verify(forged, sets[0]!, options))).toBe("algorithm");
    expect(await reason(Jwt.verify(forged, sets[1]!, options))).toBe("unknown-key");
    // The same key, for another algorithm than its own
    const other = await jose.importPKCS8(await jose.exportPKCS8(privateKey), "RS512");
    expect(
      await reason(Jwt.verify(await make({}, { alg: "RS512" }).sign(other), publicKey, options)),
    ).toBe("algorithm");
    expect(
      await reason(
        Jwt.verify(
          await make({}, { alg: "RS512" }).sign(other),
          Jwks.local({ keys: [{ ...jwk, alg: "RS256" }] }),
          options,
        ),
      ),
    ).toBe("unknown-key");
    // A key that the token brings along
    const evil = await pair("RS256");
    const own = await make({}, { alg: "RS256", jwk: await jose.exportJWK(evil.publicKey) }).sign(
      evil.privateKey,
    );
    expect(await reason(Jwt.verify(own, publicKey, options))).toBe("signature");
  });

  it("refuses any change", async () => {
    const { privateKey, publicKey } = await pair();
    const token = await make().sign(privateKey);
    const [head, , signature] = token.split(".") as [string, string, string];
    expect(
      await reason(
        Jwt.verify(
          `${head}.${part({ sub: "eve", iss: issuer, aud: audience, exp: NOW + 60 })}.${signature}`,
          publicKey,
          options,
        ),
      ),
    ).toBe("signature");
    for (let i = 0; i < token.length; i++) {
      const changed = token.slice(0, i) + (token[i] === "A" ? "B" : "A") + token.slice(i + 1);
      expect(["malformed", "signature", "algorithm"]).toContain(
        await reason(Jwt.verify(changed, publicKey, options)),
      );
    }
    for (const bad of [
      "",
      ".",
      "..",
      "a.b.c",
      `${token}.`,
      `${token}=`,
      ` ${token}`,
      `${token}\n`,
      `${token}.x.y`,
      token.slice(0, token.lastIndexOf(".")),
      `${part("[]")}.${part("{}")}.AA`,
      `${part("null")}..AA`,
    ]) {
      expect(await reason(Jwt.verify(bad, publicKey, options))).toBe("malformed");
    }
    for (const size of [0, 1, 63, 65])
      expect(["malformed", "signature"]).toContain(
        await reason(
          Jwt.verify(
            `${head}.${token.split(".")[1]}.${Base64.encodeUrl(new Uint8Array(size))}`,
            publicKey,
            options,
          ),
        ),
      );
    const critical = await make({}, { crit: ["b64"], b64: true }).sign(privateKey);
    expect(await reason(Jwt.verify(critical, publicKey, options))).toBe("malformed");
  });

  it("checks who issued it and whom it is for", async () => {
    const { privateKey, publicKey } = await pair();
    const check = async (claims: jose.JWTPayload, extra = {}) =>
      Jwt.verify(await make(claims).sign(privateKey), publicKey, { ...options, ...extra });
    for (const iss of [undefined, "", `${issuer}/`, "https://evil.com"])
      expect(await reason(check({ iss: iss! }))).toBe("issuer");
    for (const aud of [undefined, "", [], ["x", "y"], `${audience}.evil.com`])
      expect(await reason(check({ aud: aud! }))).toBe("audience");
    await expectOk(check({ aud: ["x", audience] }));
    await expectOk(check({ iss: "b", aud: "d" }, { issuer: ["a", "b"], audience: ["c", "d"] }));
    // As when an environment variable is missing
    for (const extra of [
      { issuer: undefined },
      { issuer: "" },
      { audience: undefined },
      { audience: [] },
      { audience: [undefined] },
    ]) {
      await expectError(check({ iss: undefined!, aud: undefined! }, extra), "CryptoError");
    }
  });

  it("checks the dates, to the second", async () => {
    const { privateKey, publicKey } = await pair();
    const check = async (claims: jose.JWTPayload, extra = {}) =>
      Jwt.verify(await make(claims).sign(privateKey), publicKey, { ...options, ...extra });
    await expectOk(check({ exp: NOW + 1, nbf: NOW }));
    expect(await expectError(check({ exp: NOW }), "TokenExpired")).toMatchObject({
      expiredAt: NOW,
    });
    expect(await reason(check({ nbf: NOW + 1 }))).toBe("not-yet-valid");
    await expectOk(check({ exp: NOW - 4, nbf: NOW - 9 }, { toleranceSeconds: 5 }));
    await expectOk(check({ nbf: NOW + 5 }, { toleranceSeconds: 5 }));
    expect(await reason(check({ exp: NOW - 5 }, { toleranceSeconds: 5 }))).toBe("TokenExpired");
    expect(await reason(check({ exp: undefined! }))).toBe("no-expiry");
    await expectOk(check({ exp: undefined! }, { allowNoExpiry: true }));
    const body = part({ sub: "ada", iss: issuer, aud: audience, exp: `${NOW + 60}` });
    const signed = `${part({ alg: "EdDSA" })}.${body}`;
    const signature = new Uint8Array(
      await crypto.subtle.sign("Ed25519", privateKey, new TextEncoder().encode(signed)),
    );
    expect(
      await reason(Jwt.verify(`${signed}.${Base64.encodeUrl(signature)}`, publicKey, options)),
    ).toBe("malformed");
  });

  it("checks the type, and the claims with the schema", async () => {
    const { privateKey, publicKey } = await pair();
    const access = { ...options, type: "at+jwt" };
    await expectOk(
      Jwt.verify(await make({}, { typ: "at+jwt" }).sign(privateKey), publicKey, access),
    );
    await expectOk(
      Jwt.verify(await make({}, { typ: "application/AT+JWT" }).sign(privateKey), publicKey, access),
    );
    for (const typ of ["JWT", undefined])
      expect(
        await reason(Jwt.verify(await make({}, { typ: typ! }).sign(privateKey), publicKey, access)),
      ).toBe("type");
    await expectError(
      Jwt.verify(await make({ sub: undefined! }).sign(privateKey), publicKey, options),
      "SchemaError",
    );
  });

  it("refuses a key that can never verify a token", async () => {
    const token = await make().sign((await pair()).privateKey);
    const rsa = (name: string, hash: string, modulusLength: number) =>
      crypto.subtle.generateKey(
        { name, hash, modulusLength, publicExponent: new Uint8Array([1, 0, 1]) },
        false,
        ["sign", "verify"],
      ) as Promise<CryptoKeyPair>;
    for (const key of [
      (await pair()).privateKey,
      (await rsa("RSASSA-PKCS1-v1_5", "SHA-1", 2048)).publicKey,
      (await rsa("RSASSA-PKCS1-v1_5", "SHA-256", 1024)).publicKey,
      (await crypto.subtle.generateKey({ name: "AES-GCM", length: 256 }, false, [
        "encrypt",
      ])) as CryptoKey,
    ])
      await expectError(Jwt.verify(token, key, options), "CryptoError");
  });
});

describe("Jwks", () => {
  it("skips the keys that are not for verifying this token", async () => {
    const { privateKey, publicKey } = await pair("ES256");
    const jwk = await jose.exportJWK(publicKey);
    const token = await make({}, { alg: "ES256", kid: "a" }).sign(privateKey);
    const verify = (keys: object[]) => Jwt.verify(token, Jwks.local({ keys }), options);
    const right = { ...jwk, kid: "a" };
    const rsa = { ...(await jose.exportJWK((await pair("RS256")).publicKey)), kid: "a" };
    await expectOk(verify([{}, { kty: "new", kid: "a" }, rsa, right]));
    // More members than Web Crypto wants, also those of a private key
    await expectOk(
      verify([
        {
          ...right,
          ...(await jose.exportJWK(privateKey)),
          use: "sig",
          alg: "ES256",
          key_ops: ["verify"],
          ext: false,
          x5t: "x",
        },
      ]),
    );
    for (const bad of [
      { kid: "b" },
      { kid: undefined },
      { use: "enc" },
      { alg: "ES384" },
      { key_ops: ["encrypt"] },
      { x: "AA" },
      { crv: "P-384" },
    ]) {
      expect(await reason(verify([{ ...right, ...bad }]))).toBe("unknown-key");
    }
    await expectError(Jwt.verify(token, Jwks.local({} as never), options), "JwksError");
    const remote = Jwks.remote("https://a.b", { maxAgeMs: -1 });
    await expectError(Jwt.verify(token, remote, options), "JwksError");
  });

  it("needs a kid only when several keys could be it", async () => {
    const { privateKey, publicKey } = await pair();
    const [jwk, other] = [
      await jose.exportJWK(publicKey),
      await jose.exportJWK((await pair()).publicKey),
    ];
    const token = await make().sign(privateKey);
    await expectOk(Jwt.verify(token, Jwks.local({ keys: [jwk] }), options));
    expect(await reason(Jwt.verify(token, Jwks.local({ keys: [jwk, other] }), options))).toBe(
      "unknown-key",
    );
  });

  it("refuses an RSA key of the set that is too short", async () => {
    const { publicKey, privateKey } = await crypto.subtle.generateKey(
      {
        name: "RSASSA-PKCS1-v1_5",
        hash: "SHA-256",
        modulusLength: 1024,
        publicExponent: new Uint8Array([1, 0, 1]),
      },
      true,
      ["sign", "verify"],
    );
    const signed = `${part({ alg: "RS256" })}.${part({ sub: "ada", iss: issuer, aud: audience, exp: NOW + 60 })}`;
    const signature = new Uint8Array(
      await crypto.subtle.sign("RSASSA-PKCS1-v1_5", privateKey, new TextEncoder().encode(signed)),
    );
    expect(
      await reason(
        Jwt.verify(
          `${signed}.${Base64.encodeUrl(signature)}`,
          Jwks.local({ keys: [await jose.exportJWK(publicKey)] }),
          options,
        ),
      ),
    ).toBe("unknown-key");
  });

  it("loads the keys once, again for a new kid, and again when they are old", async () => {
    const [a, b] = [await pair(), await pair()];
    const keys: object[] = [{ ...(await jose.exportJWK(a.publicKey)), kid: "a" }];
    const fetch = vi.fn(async () => Response.json({ keys }));
    const set = Jwks.remote("https://auth.example.com/jwks", { fetch });
    expect(fetch).not.toHaveBeenCalled();
    const [first, second] = [
      await make({}, { kid: "a" }).sign(a.privateKey),
      await make({ exp: NOW + 10_000 }, { kid: "b" }).sign(b.privateKey),
    ];
    const at = (seconds: number) => vi.setSystemTime((NOW + seconds) * 1000);

    for (let i = 0; i < 3; i++) await expectOk(Jwt.verify(first, set, options));
    expect(fetch).toHaveBeenCalledTimes(1);
    // The provider adds a key. Until the cooldown ends, an unknown one is just unknown.
    keys.push({ ...(await jose.exportJWK(b.publicKey)), kid: "b" });
    at(29);
    for (let i = 0; i < 3; i++)
      expect(await reason(Jwt.verify(second, set, options))).toBe("unknown-key");
    expect(fetch).toHaveBeenCalledTimes(1);
    at(30);
    await expectOk(Jwt.verify(second, set, options));
    expect(fetch).toHaveBeenCalledTimes(2);
    // And removes it: after `maxAgeMs` it stops working.
    keys.pop();
    at(629);
    await expectOk(Jwt.verify(second, set, options));
    at(630);
    expect(await reason(Jwt.verify(second, set, options))).toBe("unknown-key");
    expect(fetch).toHaveBeenCalledTimes(3);
  });

  it("tells keys that could not be loaded from a bad token, and tries again", async () => {
    const { privateKey, publicKey } = await pair();
    const token = await make().sign(privateKey);
    const good = async () => Response.json({ keys: [await jose.exportJWK(publicKey)] });
    const answers = [
      async () => new Response("", { status: 503 }),
      async () => new Response("<html>"),
      async () => Response.json({ keys: "x" }),
      async () => Response.json([]),
      async () => {
        throw new Error("offline");
      },
      good,
    ];
    const set = Jwks.remote("https://auth.example.com/jwks", { fetch: () => answers.shift()!() });
    for (let i = 0; i < 5; i++) await expectError(Jwt.verify(token, set, options), "JwksError");
    await expectOk(Jwt.verify(token, set, options));
    // What is not a token never causes a request.
    const fetch = vi.fn(good);
    for (const bad of ["x", `${part({ alg: "none" })}.e30.AA`])
      await expectError(
        Jwt.verify(bad, Jwks.remote("https://a.b/jwks", { fetch }), options),
        "InvalidToken",
      );
    expect(fetch).not.toHaveBeenCalled();
  });
});

it.each(["EdDSA", "ES256", "RS256"] as const)(
  "verifies a token issued by Better Auth with %s",
  async (alg) => {
    const baseURL = "https://app.example.com";
    const auth = betterAuth({
      baseURL,
      secret: "a secret of enough length for a test 123456",
      database: memoryAdapter({ user: [], session: [], account: [], verification: [], jwks: [] }),
      emailAndPassword: { enabled: true },
      plugins: [jwt({ jwks: { keyPairConfig: { alg } } })],
    });
    const signUp = await auth.handler(
      new Request(`${baseURL}/api/auth/sign-up/email`, {
        method: "POST",
        headers: { "content-type": "application/json", origin: baseURL },
        body: JSON.stringify({ name: "Ada", email: "ada@example.com", password: "password123" }),
      }),
    );
    expect(signUp.status).toBe(200);
    const cookie = signUp.headers
      .getSetCookie()
      .map((line) => line.split(";")[0])
      .join("; ");
    const answer = await auth.handler(
      new Request(`${baseURL}/api/auth/token`, { headers: { cookie } }),
    );
    const { token } = (await answer.json()) as { token: string };
    const Session = z.object({ sub: z.string(), email: z.string(), name: z.string() });
    const expected = { schema: Session, issuer: baseURL, audience: baseURL };

    const remote = Jwks.remote(`${baseURL}/api/auth/jwks`, {
      fetch: (url, init) => auth.handler(new Request(url, init)),
    });
    expect(await expectOk(Jwt.verify(token, remote, expected))).toMatchObject({
      email: "ada@example.com",
      name: "Ada",
    });
    expect(
      await expectOk(Jwt.verify(token, Jwks.local(await auth.api.getJwks()), expected)),
    ).toMatchObject({ email: "ada@example.com" });
    expect(
      await reason(Jwt.verify(token, remote, { ...expected, audience: "https://api.example.com" })),
    ).toBe("audience");
  },
);
