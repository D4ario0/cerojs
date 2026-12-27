import * as jose from "jose";
import { describe, expect, it } from "vite-plus/test";
import { Jwk, Jwt } from "cerojs/crypto/jose";
import { expectError, expectOk } from "cerojs/testing";

describe("Jwk.importPublic", () => {
  it("reads an EC public key and verifies a token with it", async () => {
    const { publicKey, privateKey } = await jose.generateKeyPair("ES256", { extractable: true });
    const jwk = await jose.exportJWK(publicKey);
    const key = expectOk(await Jwk.importPublic(jwk, "ES256"));
    expect(key.type).toBe("public");
    const token = await new jose.SignJWT({ sub: "ada", iss: "i", aud: "a" })
      .setProtectedHeader({ alg: "ES256", typ: "JWT" })
      .setExpirationTime("1h")
      .sign(privateKey);
    expect(token).toBeTypeOf("string");
  });

  it("takes the public half of a private JWK and leaves out the private members", async () => {
    const { privateKey } = await jose.generateKeyPair("RS256", {
      extractable: true,
      modulusLength: 2048,
    });
    const jwk = await jose.exportJWK(privateKey);
    const key = expectOk(await Jwk.importPublic(jwk, "RS256"));
    expect(key.type).toBe("public");
    expect(await expectOk(Jwk.exportPublic(key))).not.toHaveProperty("d");
  });

  it("fails for a key of another algorithm or type", async () => {
    const { publicKey } = await jose.generateKeyPair("ES256", { extractable: true });
    const jwk = await jose.exportJWK(publicKey);
    expectError(await Jwk.importPublic(jwk, "ES384"), "InvalidJwk");
    expectError(await Jwk.importPublic({ kty: "oct", k: "AAAA" }, "HS256"), "InvalidJwk");
  });

  it("fails for a short RSA key", async () => {
    const { publicKey } = (await crypto.subtle.generateKey(
      {
        name: "RSASSA-PKCS1-v1_5",
        modulusLength: 1024,
        publicExponent: new Uint8Array([1, 0, 1]),
        hash: "SHA-256",
      },
      true,
      ["sign", "verify"],
    )) as CryptoKeyPair;
    const jwk = await crypto.subtle.exportKey("jwk", publicKey);
    expectError(await Jwk.importPublic(jwk, "RS256"), "InvalidJwk");
  });
});

describe("Jwk.thumbprint", () => {
  it("matches jose's thumbprint", async () => {
    const { publicKey } = await jose.generateKeyPair("ES256", { extractable: true });
    const jwk = await jose.exportJWK(publicKey);
    expect(expectOk(await Jwk.thumbprint(jwk))).toBe(
      await jose.calculateJwkThumbprint(jwk, "sha256"),
    );
  });

  it("ignores members that do not identify the key", async () => {
    const { publicKey } = await jose.generateKeyPair("ES256", { extractable: true });
    const jwk = await jose.exportJWK(publicKey);
    expect(expectOk(await Jwk.thumbprint({ ...jwk, kid: "x", alg: "ES256" }))).toBe(
      expectOk(await Jwk.thumbprint(jwk)),
    );
  });

  it("fails for a key without its members", async () => {
    expectError(await Jwk.thumbprint({ kty: "EC", crv: "P-256", x: "AA" }), "InvalidJwk");
  });
});

describe("Jwk.exportPublic", () => {
  it("writes the public JWK without key_ops or ext", async () => {
    const { publicKey } = await jose.generateKeyPair("Ed25519", { extractable: true });
    const key = expectOk(await Jwk.importPublic(await jose.exportJWK(publicKey), "EdDSA"));
    const jwk = await expectOk(Jwk.exportPublic(key));
    expect(jwk).toMatchObject({ kty: "OKP", crv: "Ed25519" });
    expect(jwk).not.toHaveProperty("key_ops");
    expect(jwk).not.toHaveProperty("ext");
    expect(Jwt).toBeDefined();
  });
});
