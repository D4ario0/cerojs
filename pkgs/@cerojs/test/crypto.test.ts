import * as node from "node:crypto";
import { describe, expect, expectTypeOf, it, onTestFinished, vi } from "vite-plus/test";
import type { AnyTaggedError, AsyncResult, Result } from "cerojs";
import * as Crypto from "cerojs/crypto";
import {
  Aead,
  ChaCha20,
  Cipher,
  Hash,
  Kdf,
  KeyAgreement,
  KeyFormat,
  KeyWrap,
  Mac,
  SecureRandom,
  Sha3,
  Signature,
  WebCrypto,
  type CryptoError,
  type DecryptionFailed,
  type InvalidKey,
} from "cerojs/crypto";
import { Bytes, Hex, Utf8 } from "cerojs/encoding";
import { Redacted } from "cerojs/logging";
import { expectError, expectOk } from "cerojs/testing";
import { uniformInt } from "../src/_internal/uniform-int.ts";

const hex = (text: string) => expectOk(Hex.decode(text));
const text = (bytes: Uint8Array) => expectOk(Utf8.decode(bytes));
const random = (size: number) => expectOk(SecureRandom.randomBytes(size));
const same = (a: Uint8Array, b: Uint8Array) => expect(Hex.encode(a)).toBe(Hex.encode(b));
const refused = async (result: PromiseLike<Result<unknown, AnyTaggedError>>) =>
  expectError((await result) as Result<unknown, CryptoError>, "CryptoError");
const hashes = [
  ["SHA-256", "sha256"],
  ["SHA-384", "sha384"],
  ["SHA-512", "sha512"],
] as const;

it("exports one module per job and the errors", () => {
  expect(Object.keys(Crypto).sort()).toEqual([
    "Aead",
    "ChaCha20",
    "Cipher",
    "CryptoError",
    "DecryptionFailed",
    "Hash",
    "InvalidKey",
    "Kdf",
    "KeyAgreement",
    "KeyFormat",
    "KeyWrap",
    "Mac",
    "SecureRandom",
    "Sha3",
    "Signature",
    "UnsupportedAlgorithm",
    "UnwrapFailed",
    "WebCrypto",
  ]);
});

it("returns a Result where it can fail, and a boolean from verify", () => {
  expectTypeOf(Hash.digest).returns.toEqualTypeOf<
    AsyncResult<Uint8Array<ArrayBuffer>, CryptoError>
  >();
  expectTypeOf(Signature.verify).returns.toEqualTypeOf<Promise<boolean>>();
  expectTypeOf(SecureRandom.uuidV4).returns.toEqualTypeOf<string>();
  type Failure<F extends (...args: any[]) => PromiseLike<Result<any, any>>> = Result.InferError<
    Awaited<ReturnType<F>>
  >;
  expectTypeOf<Failure<typeof Aead.decrypt>>().toEqualTypeOf<DecryptionFailed | CryptoError>();
  expectTypeOf<Failure<typeof KeyFormat.decode>>().toEqualTypeOf<InvalidKey | CryptoError>();
  expectTypeOf<Failure<typeof KeyAgreement.derive>>().toEqualTypeOf<InvalidKey | CryptoError>();
});

describe("Hash", () => {
  it("matches node:crypto, for text, views and shared memory", async () => {
    const message = "mañana 🌞";
    const bytes = Utf8.encode(message);
    for (const backing of [new ArrayBuffer(64), new SharedArrayBuffer(64)]) {
      const view = new Uint8Array(backing, 3, bytes.length);
      view.set(bytes);
      for (const [algorithm, name] of hashes) {
        const expected = node.createHash(name).update(message).digest();
        same(await expectOk(Hash.digest(message, algorithm)), expected);
        same(await expectOk(Hash.digest(view, algorithm)), expected);
      }
      same(await expectOk(Hash.sha1(view)), node.createHash("sha1").update(message).digest());
    }
  });

  it("takes SHA-1 only by its own name", async () => {
    expect(Hex.encode(await expectOk(Hash.sha1("abc")))).toBe(
      "a9993e364706816aba3e25717850c26c9cd0d89d",
    );
    await refused(Hash.digest("", "SHA-1" as Hash.Algorithm));
  });
});

describe("Sha3", () => {
  const algorithms = ["SHA3-256", "SHA3-384", "SHA3-512"] as const;

  it("matches node:crypto with noble and with the platform, for every length around a block", async () => {
    const data = node.randomBytes(300);
    for (const algorithm of algorithms) {
      for (const length of [0, 1, 71, 72, 73, 103, 104, 105, 135, 136, 137, 300]) {
        const bytes = new Uint8Array(data.subarray(0, length));
        const expected = node.createHash(algorithm.toLowerCase()).update(bytes).digest();
        same(await expectOk(Sha3.digest(bytes, algorithm, { native: false })), expected);
        same(await expectOk(Sha3.digest(bytes, algorithm, { native: true })), expected);
      }
    }
  });

  it.each([true, false])("takes text and shared memory, with native: %s", async (native) => {
    // From FIPS 202
    const abc = "3a985da74fe225b2045c172d6bd390bd855f086e3e9d525b46bfe24511431532";
    expect(Hex.encode(await expectOk(Sha3.digest("abc", "SHA3-256", { native })))).toBe(abc);
    const view = new Uint8Array(new SharedArrayBuffer(8), 2, 3);
    view.set([97, 98, 99]);
    const digest = await expectOk(Sha3.digest(view, "SHA3-256", { native }));
    expect(Hex.encode(digest)).toBe(abc);
    expect(digest.constructor).toBe(Uint8Array); // not a Buffer
  });

  it("uses noble when the platform refuses the name, as Workers does", async () => {
    const createHash = vi.fn(() => {
      throw new Error("Digest method not supported");
    });
    vi.stubGlobal("process", { getBuiltinModule: () => ({ createHash }) });
    onTestFinished(() => void vi.unstubAllGlobals());
    const digest = await expectOk(Sha3.digest("abc"));
    expect(createHash).toHaveBeenCalledOnce();
    expect(Hex.encode(digest).slice(0, 8)).toBe("3a985da7");
  });

  it("fails for an algorithm it does not have", async () => {
    await refused(Sha3.digest("", "SHA-256" as Sha3.Algorithm));
  });
});

describe("Mac", () => {
  it("matches RFC 4231 and node:crypto", async () => {
    const secret = new Uint8Array(20).fill(0x0b);
    for (const [algorithm, name] of hashes) {
      const key = await expectOk(Mac.key(secret, algorithm));
      expect(key.extractable).toBe(false);
      const tag = await expectOk(Mac.sign("Hi There", key));
      if (name === "sha256")
        expect(Hex.encode(tag)).toBe(
          "b0344c61d8db38535ca8afceaf0bf12b881dc200c9833da726e9376c2e32cff7",
        );
      same(tag, node.createHmac(name, secret).update("Hi There").digest());
      expect(await Mac.verify("Hi There", tag, key)).toBe(true);
      expect(await Mac.verify("hi there", tag, key)).toBe(false);
      expect(await Mac.verify("Hi There", tag.subarray(1), key)).toBe(false);
      expect(await Mac.verify("Hi There", tag, await expectOk(Mac.generateKey(algorithm)))).toBe(
        false,
      );
    }
  });

  it("fails on an empty secret and refuses on a key for something else", async () => {
    await expectError(Mac.key(new Uint8Array()), "InvalidKey");
    await refused(Mac.sign("x", await expectOk(Aead.generateKey())));
    await refused(Mac.generateKey("SHA-1" as Mac.Algorithm));
  });
});

describe("verify", () => {
  it("is false and never an object, whatever goes wrong", async () => {
    const mac = await expectOk(Mac.generateKey());
    const pair = await expectOk(Signature.generateKey());
    const none = { subtle: undefined } as unknown as Crypto;
    const broken = {
      subtle: { verify: () => Promise.reject(new Error("no")) },
    } as unknown as Crypto;
    const tag = await expectOk(Mac.sign("x", mac));
    const signature = await expectOk(Signature.sign("x", pair.privateKey));
    expect(await Mac.verify("x", tag, mac)).toBe(true);
    expect(await Signature.verify("x", signature, pair.publicKey)).toBe(true);
    for (const provider of [none, broken]) {
      expect(await Mac.verify("x", tag, mac, provider)).toBe(false);
      expect(await Signature.verify("x", signature, pair.publicKey, provider)).toBe(false);
    }
    // A key for something else, and one that may only sign
    expect(await Mac.verify("x", tag, pair.publicKey)).toBe(false);
    expect(await Signature.verify("x", signature, mac)).toBe(false);
    expect(await Signature.verify("x", signature, pair.privateKey)).toBe(false);
  });
});

it("refuses an RSA signature that lost its leading zero, which OpenSSL takes", async () => {
  for (const algorithm of ["RSA-PSS", "RSASSA-PKCS1-v1_5"] as const) {
    const { privateKey, publicKey } = await expectOk(Signature.generateKey(algorithm));
    // About one signature in 256 starts with 0.
    for (let i = 0; ; i++) {
      const signature = await expectOk(Signature.sign(`${i}`, privateKey));
      if (signature[0] !== 0) continue;
      expect(await Signature.verify(`${i}`, signature, publicKey)).toBe(true);
      expect(await Signature.verify(`${i}`, signature.slice(1), publicKey)).toBe(false);
      break;
    }
  }
}, 60_000);

describe("Aead", () => {
  it("reads what node:crypto encrypts, and the reverse", async () => {
    for (const size of [16, 24, 32] as const) {
      const [raw, data, additionalData] = [random(size), random(100), random(9)];
      const key = await expectOk(Aead.key(raw));
      const { iv, ciphertext } = await expectOk(Aead.encrypt(data, key, { additionalData }));
      const decipher = node.createDecipheriv(`aes-${size * 8}-gcm` as "aes-256-gcm", raw, iv);
      decipher.setAAD(additionalData).setAuthTag(ciphertext.subarray(-16));
      same(Buffer.concat([decipher.update(ciphertext.subarray(0, -16)), decipher.final()]), data);

      const nodeIv = random(12);
      const cipher = node
        .createCipheriv(`aes-${size * 8}-gcm` as "aes-256-gcm", raw, nodeIv)
        .setAAD(additionalData);
      const sealed = {
        iv: nodeIv,
        ciphertext: Bytes.concat([cipher.update(data), cipher.final(), cipher.getAuthTag()]),
      };
      same(await expectOk(Aead.decrypt(sealed, key, { additionalData })), data);
    }
  });

  it("fails on any change, another key or other additional data", async () => {
    const key = await expectOk(Aead.generateKey());
    expect(key.extractable).toBe(false);
    const options = { additionalData: "tenant" };
    const sealed = await expectOk(Aead.encrypt("café", key, options));
    expect(sealed.iv).not.toEqual((await expectOk(Aead.encrypt("café", key, options))).iv);
    expect(text(await expectOk(Aead.decrypt(sealed, key, options)))).toBe("café");
    await expectError(Aead.decrypt(sealed, key), "DecryptionFailed");
    await expectError(
      Aead.decrypt(sealed, await expectOk(Aead.generateKey()), options),
      "DecryptionFailed",
    );
    for (const bytes of [sealed.iv, sealed.ciphertext]) {
      bytes[0]! ^= 1;
      await expectError(Aead.decrypt(sealed, key, options), "DecryptionFailed");
      bytes[0]! ^= 1;
    }
    for (const iv of [new Uint8Array(), new Uint8Array(8)])
      await expectError(Aead.decrypt({ ...sealed, iv }, key), "DecryptionFailed");
    await expectError(
      Aead.decrypt({ ...sealed, ciphertext: new Uint8Array(3) }, key),
      "DecryptionFailed",
    );
  });

  it("fails on a key of another size, and refuses on a key it cannot use", async () => {
    await expectError(Aead.key(new Uint8Array(15)), "InvalidKey");
    await refused(Aead.generateKey({ length: 100 as 128 }));
    await refused(Aead.encrypt("x", await expectOk(Mac.generateKey())));
    const encryptOnly = await expectOk(
      KeyFormat.decode(random(32), "raw", { algorithm: "AES-GCM", usages: ["encrypt"] }),
    );
    await refused(Aead.decrypt(await expectOk(Aead.encrypt("x", encryptOnly)), encryptOnly));
  });
});

describe("ChaCha20", () => {
  const ways = [true, false];
  const options = { authTagLength: 16 };

  it.each(ways)("reads the message of RFC 8439, section 2.8.2, with native: %s", async (native) => {
    const key = expectOk(ChaCha20.key(Uint8Array.from({ length: 32 }, (_, i) => 0x80 + i)));
    const sealed = {
      iv: hex("070000004041424344454647"),
      ciphertext: hex(
        "d31a8d34648e60db7b86afbc53ef7ec2a4aded51296e08fea9e2b5a736ee62d63dbea45e8ca9671282fafb69da92728b1a71de0a9e060b2905d6a5b67ecd3b3692ddbd7f2d778b8c9803aee328091b58fab324e4fad675945585808b4831d7bc3ff4def08e4b7a9de576d26586cec64b61161ae10b594f09e26a7e902ecbd0600691",
      ),
    };
    const additionalData = hex("50515253c0c1c2c3c4c5c6c7");
    const plain = await expectOk(ChaCha20.decrypt(sealed, key, { additionalData, native }));
    expect(text(plain)).toBe(
      "Ladies and Gentlemen of the class of '99: If I could offer you only one tip for the future, sunscreen would be it.",
    );
    expect(plain.constructor).toBe(Uint8Array);
  });

  it("reads what the other way and node:crypto write, of any length", async () => {
    const key = ChaCha20.generateKey();
    for (const length of [0, 1, 15, 16, 17, 63, 64, 65, 255, 256, 1000]) {
      const data = random(length);
      const additionalData = random(length % 40);
      for (const native of ways) {
        const { iv, ciphertext } = await expectOk(
          ChaCha20.encrypt(data, key, { additionalData, native }),
        );
        expect(ciphertext.length).toBe(length + 16);
        same(
          await expectOk(
            ChaCha20.decrypt({ iv, ciphertext }, key, { additionalData, native: !native }),
          ),
          data,
        );
        const cipher = node.createCipheriv("chacha20-poly1305", key.reveal(), iv, options);
        cipher.setAAD(additionalData, { plaintextLength: length });
        same(ciphertext, Bytes.concat([cipher.update(data), cipher.final(), cipher.getAuthTag()]));
      }
    }
  });

  it.each(ways)("fails on any change, with native: %s", async (native) => {
    const key = ChaCha20.generateKey();
    const { iv, ciphertext } = await expectOk(
      ChaCha20.encrypt("hello", key, { additionalData: "a", native }),
    );
    const flip = (bytes: Uint8Array, at: number) =>
      bytes.map((byte, i) => (i === at ? byte ^ 1 : byte));
    const open = (sealed: Aead.Sealed, other = key, additionalData = "a") =>
      expectError(ChaCha20.decrypt(sealed, other, { additionalData, native }), "DecryptionFailed");
    for (let i = 0; i < ciphertext.length; i++) await open({ iv, ciphertext: flip(ciphertext, i) });
    await open({ iv: flip(iv, 0), ciphertext });
    await open({ iv, ciphertext }, ChaCha20.generateKey());
    await open({ iv, ciphertext }, key, "b");
    await open({ iv, ciphertext: ciphertext.subarray(0, 15) });
    await open({ iv: random(24), ciphertext });
  });

  it("has a key of 32 bytes that does not print, and refuses on another", async () => {
    const bytes = random(32);
    const key = expectOk(ChaCha20.key(bytes));
    const copy = bytes.slice();
    bytes.fill(0);
    same(key.reveal(), copy);
    expect(`${key} ${JSON.stringify({ key })}`).toBe('[Redacted] {"key":"[Redacted]"}');
    expectError(ChaCha20.key(random(31)), "InvalidKey");
    await refused(
      ChaCha20.encrypt("", (await expectOk(Aead.generateKey())) as unknown as ChaCha20.Key),
    );
    await refused(ChaCha20.encrypt("", Redacted.make(random(16))));
  });

  it("uses noble when the platform refuses the name, as Bun does", async () => {
    const createCipheriv = vi.fn(() => {
      throw new Error("Unknown cipher");
    });
    const key = ChaCha20.generateKey();
    vi.stubGlobal("process", { getBuiltinModule: () => ({ createCipheriv }) });
    onTestFinished(() => void vi.unstubAllGlobals());
    const sealed = await expectOk(ChaCha20.encrypt("hello", key));
    expect(createCipheriv).toHaveBeenCalledOnce();
    expect(text(await expectOk(ChaCha20.decrypt(sealed, key)))).toBe("hello");
  });
});

describe("Cipher", () => {
  it.each([
    ["AES-CBC", "aes-256-cbc"],
    ["AES-CTR", "aes-256-ctr"],
  ] as const)("%s matches node:crypto", async (algorithm, name) => {
    const key = await expectOk(Cipher.generateKey(algorithm, { extractable: true }));
    const [raw, iv, data] = [await expectOk(KeyFormat.encode(key, "raw")), random(16), random(100)];
    const cipher = node.createCipheriv(name, raw, iv);
    const ciphertext = await expectOk(Cipher.encrypt(data, key, { iv }));
    same(ciphertext, Buffer.concat([cipher.update(data), cipher.final()]));
    same(await expectOk(Cipher.decrypt(ciphertext, key, { iv })), data);
    await refused(Cipher.encrypt("x", key, { iv: iv.slice(1) }));
    await refused(Cipher.encrypt("x", key, { iv, counterLength: 0 }));
    await expectError(Cipher.decrypt(ciphertext, key, { iv: iv.slice(1) }), "DecryptionFailed");
  });

  it("fails on CBC data of a wrong length", async () => {
    const key = await expectOk(Cipher.generateKey("AES-CBC"));
    await expectError(
      Cipher.decrypt(new Uint8Array(17), key, { iv: random(16) }),
      "DecryptionFailed",
    );
  });
});

describe("Kdf", () => {
  it("matches RFC 5869 and node:crypto", async () => {
    const salt = hex("000102030405060708090a0b0c");
    same(
      await expectOk(
        Kdf.hkdf(new Uint8Array(22).fill(11), {
          salt,
          info: hex("f0f1f2f3f4f5f6f7f8f9"),
          length: 42,
        }),
      ),
      hex("3cb25f25faacd57a90434f64d0362f2a2d2d0a90cf1a5a4c5db02d56ecc4c5bf34007208d5b887185865"),
    );
    for (const [hash, name] of hashes) {
      const secret = random(32);
      same(
        await expectOk(Kdf.hkdf(secret, { salt, info: "v1", hash, length: 100 })),
        new Uint8Array(node.hkdfSync(name, secret, salt, "v1", 100)),
      );
      same(
        await expectOk(Kdf.pbkdf2("mañana", { salt, hash, iterations: 1000, length: 40 })),
        node.pbkdf2Sync("mañana", salt, 1000, 40, name),
      );
    }
  });

  it("takes a Redacted password", async () => {
    const options = { salt: random(16), iterations: 1000 };
    const plain = await expectOk(Kdf.pbkdf2("pw", options));
    same(await expectOk(Kdf.pbkdf2(Redacted.make("pw"), options)), plain);
    same(await expectOk(Kdf.pbkdf2(Redacted.make(Utf8.encode("pw")), options)), plain);
  });

  it("refuses a length or iterations that make no sense", async () => {
    const salt = random(16);
    await refused(Kdf.pbkdf2("x", { salt, iterations: 0 }));
    await refused(Kdf.hkdf(salt, { salt, info: "", length: 0.5 }));
    expect((await expectOk(Kdf.hkdf(salt, { salt, info: "", length: 8160 }))).length).toBe(8160);
    await refused(Kdf.hkdf(salt, { salt, info: "", length: 8161 }));
  });
});

describe("Signature", () => {
  it.each([
    ["Ed25519"],
    ["ECDSA"],
    ["ECDSA", "P-384", "sha384"],
    ["ECDSA", "P-521", "sha512"],
    ["RSA-PSS"],
    ["RSASSA-PKCS1-v1_5"],
  ] as const)(
    "%s %s agrees with node:crypto both ways",
    async (algorithm, curve?: "P-384" | "P-521", ecHash: string = "sha256") => {
      const { privateKey, publicKey } = await expectOk(
        Signature.generateKey(algorithm, {
          extractable: true,
          ...(curve && { curve }),
        }),
      );
      const extra =
        algorithm === "ECDSA"
          ? { dsaEncoding: "ieee-p1363" as const }
          : algorithm === "RSA-PSS"
            ? { padding: node.constants.RSA_PKCS1_PSS_PADDING, saltLength: 32 }
            : {};
      const hash = algorithm === "Ed25519" ? null : ecHash;
      const data = random(50);
      const signature = await expectOk(Signature.sign(data, privateKey));
      expect(
        node.verify(
          hash,
          data,
          { key: await expectOk(KeyFormat.encode(publicKey, "pem")), ...extra },
          signature,
        ),
      ).toBe(true);
      const theirs = node.sign(hash, data, {
        key: await expectOk(KeyFormat.encode(privateKey, "pem")),
        ...extra,
      });
      expect(await Signature.verify(data, theirs, publicKey)).toBe(true);

      expect(await Signature.verify("other", signature, publicKey)).toBe(false);
      for (const size of [0, 1, 63, 64, 65, 96, 132, 384, 1000])
        expect(await Signature.verify(data, new Uint8Array(size), publicKey)).toBe(false);
      await refused(Signature.sign(data, publicKey));
    },
  );

  it("only takes a curve for ECDSA, and one it knows", async () => {
    await refused(Signature.generateKey("Ed25519", { curve: "P-384" }));
    await refused(Signature.generateKey("ECDSA", { curve: "secp256k1" as "P-256" }));
    await refused(KeyAgreement.generateKey("X25519", { curve: "P-256" }));
  });

  it("makes private keys that cannot be exported", async () => {
    expect((await expectOk(Signature.generateKey())).privateKey.extractable).toBe(false);
  });

  it("signs with an imported PKCS#1 key and SHA-1 or SHA-256, and verifies with its modulus and exponent", async () => {
    const pair = await expectOk(Signature.generateKey("RSASSA-PKCS1-v1_5", { extractable: true }));
    const pkcs8 = await expectOk(KeyFormat.encode(pair.privateKey, "pkcs8"));
    const { n, e } = await expectOk(KeyFormat.encode(pair.publicKey, "jwk"));
    for (const hash of ["SHA-1", "SHA-256"]) {
      const algorithm = { name: "RSASSA-PKCS1-v1_5", hash };
      const privateKey = await expectOk(
        KeyFormat.decode(pkcs8, "pkcs8", { algorithm, usages: ["sign"] }),
      );
      const publicKey = await expectOk(
        KeyFormat.decode({ kty: "RSA", n, e }, "jwk", { algorithm, usages: ["verify"] }),
      );
      const signature = await expectOk(Signature.sign("<SignedInfo/>", privateKey));
      same(
        signature,
        node.sign(
          hash,
          Buffer.from("<SignedInfo/>"),
          await expectOk(KeyFormat.encode(pair.privateKey, "pem")),
        ),
      );
      expect(await Signature.verify("<SignedInfo/>", signature, publicKey)).toBe(true);
      expect(await Signature.verify("<SignedInfo />", signature, publicKey)).toBe(false);
    }
    const pss = await expectOk(
      KeyFormat.decode(pkcs8, "pkcs8", {
        algorithm: { name: "RSA-PSS", hash: "SHA-1" },
        usages: ["sign"],
      }),
    );
    await refused(Signature.sign("x", pss));
  });
});

describe("KeyFormat", () => {
  it("writes PEM as node:crypto does, and reads back every format", async () => {
    const pair = await expectOk(Signature.generateKey("RSASSA-PKCS1-v1_5", { extractable: true }));
    const algorithm = { name: "RSASSA-PKCS1-v1_5", hash: "SHA-256" };
    for (const key of [pair.privateKey, pair.publicKey]) {
      const der = key.type === "private" ? "pkcs8" : "spki";
      const pem = await expectOk(KeyFormat.encode(key, "pem"));
      const theirs =
        key.type === "private"
          ? node.createPrivateKey(pem).export({ type: "pkcs8", format: "pem" })
          : node.createPublicKey(pem).export({ type: "spki", format: "pem" });
      expect(`${pem}\n`).toBe(theirs);
      expect(
        await expectOk(
          KeyFormat.decode(pem.replaceAll("\n", "\r\n"), "pem", { algorithm, usages: key.usages }),
        ),
      ).toMatchObject({
        type: key.type,
        extractable: key.type === "public" ? expect.any(Boolean) : false,
      });
      for (const format of [der, "jwk", "pem"] as const) {
        const encoded = await expectOk(KeyFormat.encode(key, format));
        const restored = await expectOk(
          KeyFormat.decode(encoded, format, { algorithm, usages: key.usages, extractable: true }),
        );
        same(
          await expectOk(KeyFormat.encode(restored, der)),
          await expectOk(KeyFormat.encode(key, der)),
        );
      }
    }
  });

  it("reads the older RSA PRIVATE KEY, of any size", async () => {
    for (const modulusLength of [1024, 2048, 4096]) {
      const { privateKey, publicKey } = node.generateKeyPairSync("rsa", { modulusLength });
      const pem = privateKey.export({ type: "pkcs1", format: "pem" }) as string;
      expect(pem).toContain("BEGIN RSA PRIVATE KEY");
      const algorithm = { name: "RSASSA-PKCS1-v1_5", hash: "SHA-256" };
      const key = await expectOk(
        KeyFormat.decode(pem, "pem", { algorithm, usages: ["sign"], extractable: true }),
      );
      same(
        await expectOk(KeyFormat.encode(key, "pkcs8")),
        privateKey.export({ type: "pkcs8", format: "der" }),
      );
      expect(
        node.verify(
          "sha256",
          Buffer.from("hi"),
          publicKey,
          await expectOk(Signature.sign("hi", key)),
        ),
      ).toBe(true);
      await expectError(
        KeyFormat.decode(pem, "pem", { algorithm: "Ed25519", usages: ["sign"] }),
        "InvalidKey",
      );
    }
    const locked = node.generateKeyPairSync("rsa", { modulusLength: 1024 }).privateKey.export({
      type: "pkcs1",
      format: "pem",
      cipher: "aes-128-cbc",
      passphrase: "x",
    }) as string;
    await expectError(
      KeyFormat.decode(locked, "pem", {
        algorithm: { name: "RSASSA-PKCS1-v1_5", hash: "SHA-256" },
        usages: ["sign"],
      }),
      "InvalidKey",
    );
  });

  it("finds the key in a file with other things", async () => {
    const { privateKey } = await expectOk(Signature.generateKey("Ed25519", { extractable: true }));
    const pem = await expectOk(KeyFormat.encode(privateKey, "pem"));
    const file = `subject=CN = a\n-----BEGIN CERTIFICATE-----\nMIIB\n-----END CERTIFICATE-----\n${pem}\n`;
    await expectOk(KeyFormat.decode(file, "pem", { algorithm: "Ed25519", usages: ["sign"] }));
    // Reading stays linear: this would take minutes if each BEGIN looked for its END again.
    await expectError(
      KeyFormat.decode("-----BEGIN X-----".repeat(200_000), "pem", {
        algorithm: "Ed25519",
        usages: ["sign"],
      }),
      "InvalidKey",
    );
  });

  it("fails on what is not such a key", async () => {
    const { privateKey, publicKey } = await expectOk(
      Signature.generateKey("Ed25519", { extractable: true }),
    );
    const verify = { algorithm: "Ed25519", usages: ["verify"] } as const;
    const sign = { algorithm: "Ed25519", usages: ["sign"] } as const;
    const pem = await expectOk(KeyFormat.encode(privateKey, "pem"));
    for (const bad of [
      "",
      "bad",
      pem.replaceAll("PRIVATE", "RSA PRIVATE"),
      pem.replace("M", "="),
      `${pem}\n${pem}`,
    ]) {
      await expectError(KeyFormat.decode(bad, "pem", sign), "InvalidKey");
    }
    for (const bad of [new Uint8Array(), random(40)])
      await expectError(KeyFormat.decode(bad, "pkcs8", sign), "InvalidKey");
    for (const bad of [{}, { kty: "EC" }, null as unknown as JsonWebKey])
      await expectError(KeyFormat.decode(bad, "jwk", verify), "InvalidKey");
    // The other half of the pair
    await expectError(
      KeyFormat.decode(await expectOk(KeyFormat.encode(publicKey, "pem")), "pem", sign),
      "InvalidKey",
    );
    await expectError(
      KeyFormat.decode(await expectOk(KeyFormat.encode(publicKey, "jwk")), "jwk", sign),
      "InvalidKey",
    );
  });

  it("refuses a key that cannot be written, and on an algorithm or usages that do not exist", async () => {
    await refused(KeyFormat.encode(await expectOk(Aead.generateKey()), "raw"));
    await refused(KeyFormat.encode(await expectOk(Aead.generateKey({ extractable: true })), "pem"));
    await refused(
      Promise.resolve(KeyFormat.decode(random(32), "raw", { algorithm: "NOPE", usages: ["sign"] })),
    );
    await refused(
      Promise.resolve(
        KeyFormat.decode(random(32), "raw", { algorithm: "AES-GCM", usages: ["sign"] }),
      ),
    );
  });
});

describe("KeyAgreement", () => {
  it.each([
    ["X25519", undefined, 32],
    ["ECDH", "P-256", 32],
    ["ECDH", "P-384", 48],
    ["ECDH", "P-521", 66],
  ] as const)(
    "%s %s gives both sides the secret node:crypto gives",
    async (algorithm, curve, size) => {
      const mine = await expectOk(
        KeyAgreement.generateKey(algorithm, {
          extractable: true,
          ...(curve && { curve }),
        }),
      );
      const theirs = curve
        ? node.generateKeyPairSync("ec", { namedCurve: curve })
        : node.generateKeyPairSync("x25519");
      const publicKey = await expectOk(
        KeyFormat.decode(theirs.publicKey.export({ type: "spki", format: "der" }), "spki", {
          algorithm: curve ? { name: "ECDH", namedCurve: curve } : algorithm,
          usages: [],
        }),
      );
      const secret = await expectOk(KeyAgreement.derive(mine.privateKey, publicKey));
      expect(secret.length).toBe(size);
      same(
        secret,
        node.diffieHellman({
          privateKey: theirs.privateKey,
          publicKey: node.createPublicKey(await expectOk(KeyFormat.encode(mine.publicKey, "pem"))),
        }),
      );
      await refused(KeyAgreement.derive(mine.publicKey, mine.privateKey));
    },
  );

  it("refuses keys of two curves", async () => {
    const [a, b] = [
      await expectOk(KeyAgreement.generateKey("ECDH")),
      await expectOk(KeyAgreement.generateKey("ECDH", { curve: "P-384" })),
    ];
    await refused(KeyAgreement.derive(a.privateKey, b.publicKey));
  });

  it("fails on a public key that gives everyone the same secret", async () => {
    const mine = await expectOk(KeyAgreement.generateKey());
    const zero = await expectOk(
      KeyFormat.decode(new Uint8Array(32), "raw", { algorithm: "X25519", usages: [] }),
    );
    await expectError(KeyAgreement.derive(mine.privateKey, zero), "InvalidKey");
  });
});

describe("KeyWrap", () => {
  const options = { algorithm: "AES-GCM", usages: ["decrypt"] } as const;

  it("matches RFC 3394, section 4.1", async () => {
    const wrapping = await expectOk(
      KeyFormat.decode(hex("000102030405060708090a0b0c0d0e0f"), "raw", {
        algorithm: "AES-KW",
        usages: ["wrapKey", "unwrapKey"],
      }),
    );
    const key = await expectOk(
      Aead.key(hex("00112233445566778899aabbccddeeff"), { extractable: true }),
    );
    const wrapped = await expectOk(KeyWrap.wrap(key, wrapping));
    expect(Hex.encode(wrapped)).toBe("1fa68b0a8112b447aef34bd8fb5a7b829d3e862371d2cfe5");
    const restored = await expectOk(KeyWrap.unwrap(wrapped, wrapping, options));
    expect(restored.extractable).toBe(false);
    expect(
      text(await expectOk(Aead.decrypt(await expectOk(Aead.encrypt("hello", key)), restored))),
    ).toBe("hello");
    wrapped[0]! ^= 1;
    await expectError(KeyWrap.unwrap(wrapped, wrapping, options), "UnwrapFailed");
    await expectError(KeyWrap.unwrap(new Uint8Array(7), wrapping, options), "UnwrapFailed");
  });

  it("wraps with RSA-OAEP, and keeps the key out of the error", async () => {
    const pair = await expectOk(KeyWrap.generateKeyPair());
    const key = await expectOk(Aead.generateKey({ extractable: true }));
    const wrapped = await expectOk(KeyWrap.wrap(key, pair.publicKey));
    const restored = await expectOk(KeyWrap.unwrap(wrapped, pair.privateKey, options));
    expect(
      text(await expectOk(Aead.decrypt(await expectOk(Aead.encrypt("hello", key)), restored))),
    ).toBe("hello");
    const error = await expectError(
      KeyWrap.unwrap(wrapped, pair.privateKey, { ...options, format: "jwk" }),
      "UnwrapFailed",
    );
    expect(error.cause).toBeUndefined();
    await refused(KeyWrap.wrap(await expectOk(Aead.generateKey()), pair.publicKey));
  });

  it("wraps at most 318 bytes with RSA-OAEP", async () => {
    const pair = await expectOk(KeyWrap.generateKeyPair());
    const hmac = (size: number) =>
      expectOk(
        KeyFormat.decode(random(size), "raw", {
          algorithm: { name: "HMAC", hash: "SHA-256" },
          usages: ["sign"],
          extractable: true,
        }),
      );
    expect((await expectOk(KeyWrap.wrap(await hmac(318), pair.publicKey))).length).toBe(384);
    await refused(KeyWrap.wrap(await hmac(319), pair.publicKey));
  });
});

describe("SecureRandom", () => {
  it("gives any number of bytes", () => {
    for (const size of [0, 1, 65_536, 65_537, 200_000]) expect(random(size).length).toBe(size);
    expect(
      random(200_000)
        .subarray(-32)
        .some((byte) => byte !== 0),
    ).toBe(true);
    for (const size of [-1, 1.5, Infinity, NaN, Number.MAX_SAFE_INTEGER])
      expectError(SecureRandom.randomBytes(size), "CryptoError");
  });

  it("gives a secret as text, using every character in every place", () => {
    const texts = Array.from({ length: 2000 }, () => SecureRandom.text());
    for (const text of texts) expect(text).toMatch(/^[A-Z2-7]{26}$/);
    expect(new Set(texts).size).toBe(2000);
    for (let i = 0; i < 26; i++) expect(new Set(texts.map((text) => text[i])).size).toBe(32);
  });

  it("gives integers in the range, with both ends", () => {
    const seen = new Set(
      Array.from({ length: 1000 }, () => expectOk(SecureRandom.intBetween(1, 6))),
    );
    expect([...seen].sort()).toEqual([1, 2, 3, 4, 5, 6]);
    expect(expectOk(SecureRandom.intBetween(2, 3, { halfOpen: true }))).toBe(2);
    expect(
      expectOk(SecureRandom.intBetween(Number.MIN_SAFE_INTEGER, Number.MAX_SAFE_INTEGER)),
    ).toSatisfy(Number.isSafeInteger);
    for (const [min, max] of [
      [2, 1],
      [1.5, 3],
      [0, 2 ** 53],
    ] as const)
      expectError(SecureRandom.intBetween(min, max), "CryptoError");
    expectError(SecureRandom.intBetween(2, 2, { halfOpen: true }), "CryptoError");
  });

  it("draws again a number from the incomplete last round", () => {
    const draws = [0xffffffff, 5];
    expect(uniformInt(() => draws.shift()!, 1, 6)).toBe(6);
    expect(draws).toEqual([]);
  });

  it("shuffles a copy", () => {
    const items = Object.freeze([3, 1, 1, 2]);
    expect(SecureRandom.shuffle(items.values()).sort()).toEqual([1, 1, 2, 3]);
    expect(SecureRandom.shuffle([])).toEqual([]);
    const orders = new Set(
      Array.from({ length: 500 }, () => SecureRandom.shuffle(["a", "b", "c"]).join("")),
    );
    expect(orders.size).toBe(6);
  });

  it("makes ids that sort by time and never go down", () => {
    expect(SecureRandom.uuidV4()).toMatch(
      /^[a-f0-9]{8}-[a-f0-9]{4}-4[a-f0-9]{3}-[89ab][a-f0-9]{3}-[a-f0-9]{12}$/,
    );
    const time = Date.now() + 1_000_000;
    let now = time;
    const clock = vi.spyOn(Date, "now").mockImplementation(() => now);
    onTestFinished(() => clock.mockRestore());
    const uuid = SecureRandom.uuidV7();
    const ulid = SecureRandom.ulid();
    expect(uuid).toMatch(/^[a-f0-9]{8}-[a-f0-9]{4}-7[a-f0-9]{3}-[89ab][a-f0-9]{3}-[a-f0-9]{12}$/);
    expect(parseInt(uuid.slice(0, 13).replace("-", ""), 16)).toBe(time);
    expect(ulid).toMatch(/^[0-7][0-9A-HJKMNP-TV-Z]{25}$/);
    expect(
      [...ulid.slice(0, 10)].reduce(
        (n, c) => n * 32 + "0123456789ABCDEFGHJKMNPQRSTVWXYZ".indexOf(c),
        0,
      ),
    ).toBe(time);
    for (const [make, first] of [
      [SecureRandom.uuidV7, uuid],
      [SecureRandom.ulid, ulid],
    ] as const) {
      now = time;
      const ids = [first, make(), make()];
      now = time - 5;
      ids.push(make());
      now = time + 1;
      ids.push(make());
      expect(ids).toEqual([...new Set(ids)].sort());
    }
  });
});

describe("WebCrypto", () => {
  it("uses the provider it is given, and refuses without one", async () => {
    expect(expectOk(WebCrypto.get())).toBe(globalThis.crypto);
    const digest = vi.fn(async () => new ArrayBuffer(3));
    const provider = { subtle: { digest } } as unknown as Crypto;
    expect(await expectOk(Hash.digest("x", "SHA-256", provider))).toEqual(new Uint8Array(3));
    expectError(WebCrypto.get({} as Crypto), "CryptoError");
    await refused(Aead.generateKey({ provider: {} as Crypto }));
  });
});
