import { execFileSync } from "node:child_process";
import { createCipheriv, createDecipheriv, createHash, randomBytes } from "node:crypto";
import { afterEach, describe, expect, it, vi } from "vite-plus/test";
import { deriveKey } from "../src/crypto/legacy/pkcs12-kdf.ts";
import { decryptRc2 } from "../src/crypto/legacy/rc2.ts";
import { sha } from "../src/crypto/legacy/sha.ts";
import { decryptTripleDes } from "../src/crypto/legacy/triple-des.ts";

const bytes = (data: Uint8Array) => new Uint8Array(data);
const native = (key: Uint8Array) => (key.length === 16 ? "des-ede-cbc" : "des-ede3-cbc");
const encrypt = (key: Uint8Array, iv: Uint8Array, data: Uint8Array) => {
  const cipher = createCipheriv(native(key), key, iv);
  return bytes(Buffer.concat([cipher.update(data), cipher.final()]));
};

describe.each([true, false])("3DES with native: %s", (useNative) => {
  const decrypt = (key: Uint8Array, iv: Uint8Array, data: Uint8Array) =>
    decryptTripleDes(key, iv, data, { native: useNative });

  it("reads the example of NIST SP 800-67", () => {
    const key = bytes(Buffer.from("0123456789abcdef23456789abcdef01456789abcdef0123", "hex"));
    // The example has no chaining or padding, so read its first block as the `iv` of a block we add.
    const block = Buffer.from("a826fd8ce53b855f", "hex");
    const cipher = createCipheriv("des-ede3-ecb", key, null).setAutoPadding(false);
    expect(cipher.update(Buffer.from("The qufc")).toString("hex")).toBe(block.toString("hex"));
    const padding = createCipheriv("des-ede3-cbc", key, block)
      .setAutoPadding(false)
      .update(Buffer.alloc(8, 8));
    expect(
      Buffer.from(
        decrypt(key, new Uint8Array(8), bytes(Buffer.concat([block, padding])))!,
      ).toString(),
    ).toBe("The qufc");
  });

  it.each([16, 24])("reads what node:crypto encrypts, with a key of %i bytes", (size) => {
    for (let length = 0; length < 200; length++) {
      const [key, iv, data] = [
        bytes(randomBytes(size)),
        bytes(randomBytes(8)),
        bytes(randomBytes(length)),
      ];
      expect(decrypt(key, iv, encrypt(key, iv, data))).toEqual(data);
    }
  });

  it("reads a view, and leaves its input as it was", () => {
    const [key, iv, data] = [bytes(randomBytes(24)), bytes(randomBytes(8)), bytes(randomBytes(50))];
    const encrypted = encrypt(key, iv, data);
    const view = Uint8Array.of(1, 2, 3, ...encrypted, 4).subarray(3, -1);
    const before = view.slice();
    expect(decrypt(key, iv, view)).toEqual(data);
    expect(view).toEqual(before);
  });

  it("refuses the same data as node:crypto", () => {
    let refused = 0;
    const [key, iv] = [bytes(randomBytes(24)), bytes(randomBytes(8))];
    for (let i = 0; i < 3000; i++) {
      // Mostly random blocks, whose padding is right about once in 256.
      const data = bytes(randomBytes(i % 10 ? 16 : i % 40));
      const decipher = createDecipheriv("des-ede3-cbc", key, iv);
      let theirs: Uint8Array | undefined;
      try {
        theirs = bytes(Buffer.concat([decipher.update(data), decipher.final()]));
      } catch {
        refused++;
      }
      expect(decrypt(key, iv, data)).toEqual(theirs);
    }
    expect(refused).toBeGreaterThan(2500);
    expect(refused).toBeLessThan(3000);
  });
});

describe.each([
  ["SHA-1", true, "a9993e364706816aba3e25717850c26c9cd0d89d"],
  ["SHA-1", false, "a9993e364706816aba3e25717850c26c9cd0d89d"],
  ["SHA-256", true, "ba7816bf8f01cfea414140de5dae2223b00361a396177a9cb410ff61f20015ad"],
  ["SHA-256", false, "ba7816bf8f01cfea414140de5dae2223b00361a396177a9cb410ff61f20015ad"],
] as const)("%s with native: %s", (name, useNative, abc) => {
  const ours = (data: Uint8Array) => bytes(sha(name, { native: useNative })(data));
  const native = (data: Uint8Array) => bytes(createHash(name).update(data).digest());

  it("matches the standard, and node:crypto for every length around a block", () => {
    expect(Buffer.from(ours(Buffer.from("abc"))).toString("hex")).toBe(abc);
    for (let length = 0; length < 260; length++) {
      const data = bytes(randomBytes(length));
      expect(ours(data)).toEqual(native(data));
    }
    const large = bytes(randomBytes(1_000_003));
    expect(ours(large)).toEqual(native(large));
    expect(ours(large.subarray(5, 100))).toEqual(native(large.subarray(5, 100)));
  });

  it("gives a digest that later calls do not change", () => {
    let [a, b] = [bytes(randomBytes(192)), new Uint8Array()];
    b = a;
    for (let i = 0; i < 2048; i++) [a, b] = [ours(a), native(b)];
    expect(a).toEqual(b);
    const copy = a.slice();
    ours(randomBytes(64));
    expect(a).toEqual(copy);
  });
});

describe("choosing the native SHA", () => {
  const stub = (hash?: unknown) =>
    vi.spyOn(process, "getBuiltinModule").mockReturnValue((hash ? { hash } : {}) as never);
  afterEach(() => vi.restoreAllMocks());
  const abc = "a9993e364706816aba3e25717850c26c9cd0d89d";
  const digest = (options?: { native?: boolean }) =>
    Buffer.from(sha("SHA-1", options)(Buffer.from("abc"))).toString("hex");

  it("calls it only with native: true", () => {
    const hash = vi.fn(() => Uint8Array.of(1));
    stub(hash);
    expect(digest()).toBe(abc);
    expect(digest({ native: false })).toBe(abc);
    expect(hash).not.toHaveBeenCalled();
    expect(digest({ native: true })).toBe("01");
  });

  it("uses ours where it is missing or refuses the algorithm", () => {
    stub();
    expect(digest({ native: true })).toBe(abc);
    stub(() => {
      throw new Error("unsupported");
    });
    expect(digest({ native: true })).toBe(abc);
    vi.stubGlobal("process", undefined);
    const text = digest({ native: true });
    vi.unstubAllGlobals();
    expect(text).toBe(abc);
  });
});

describe("choosing the native 3DES", () => {
  const [key, iv, data] = [bytes(randomBytes(24)), bytes(randomBytes(8)), bytes(randomBytes(20))];
  afterEach(() => vi.restoreAllMocks());

  it("uses ours where node:crypto does not have it, and never retries a wrong key", () => {
    const encrypted = encrypt(key, iv, data);
    const createDecipheriv = vi.fn((): unknown => {
      throw new Error("unsupported");
    });
    vi.spyOn(process, "getBuiltinModule").mockReturnValue({ createDecipheriv } as never);
    expect(decryptTripleDes(key, iv, encrypted)).toEqual(data);
    expect(createDecipheriv).toHaveBeenCalledTimes(1);
    expect(decryptTripleDes(key, iv, encrypted, { native: false })).toEqual(data);
    expect(createDecipheriv).toHaveBeenCalledTimes(1);
    createDecipheriv.mockReturnValue({
      update: () => new Uint8Array(8),
      final: () => {
        throw new Error("bad decrypt");
      },
    });
    expect(decryptTripleDes(key, iv, encrypted)).toBeUndefined();
  });
});

describe.each([true, false])("the key derivation of PKCS#12 with native: %s", (native) => {
  const hex = (data: Uint8Array) => Buffer.from(data).toString("hex");

  it("matches the published example", () => {
    const options = {
      hash: "SHA-1",
      salt: Buffer.from("0a58cf64530d823f", "hex"),
      iterations: 1,
      native,
    } as const;
    expect(hex(deriveKey("smeg", { ...options, purpose: "key", length: 24 }))).toBe(
      "8aaae6297b6cb04642ab5b077851284eb7128f1a2a7fbca3",
    );
    expect(hex(deriveKey("smeg", { ...options, purpose: "iv", length: 8 }))).toBe(
      "79993dfe048d3b76",
    );
  });

  it("matches OpenSSL", () => {
    const passwords = [
      "",
      "prueba",
      "contraseña ñ 🌞",
      "x".repeat(31),
      "x".repeat(32),
      "largo".repeat(40),
    ];
    let n = 0;
    for (const hash of ["SHA-1", "SHA-256"] as const) {
      for (const [id, purpose] of [
        [1, "key"],
        [2, "iv"],
        [3, "mac"],
      ] as const) {
        for (const password of passwords) {
          const salt = bytes(randomBytes([1, 8, 20, 64, 65][n % 5]!));
          const [iterations, length] = [
            [1, 2, 2048][n % 3]!,
            [5, 8, 24, 32, 41, 64][(n + id) % 6]!,
          ];
          n++;
          const utf16 = Buffer.from(`${password}\0`, "utf16le").swap16();
          const theirs = execFileSync("openssl", [
            "kdf",
            "-binary",
            "-keylen",
            `${length}`,
            ...[
              `digest:${hash.replace("-", "")}`,
              `hexpass:${hex(utf16)}`,
              `hexsalt:${hex(salt)}`,
              `iter:${iterations}`,
              `id:${id}`,
            ].flatMap((option) => ["-kdfopt", option]),
            "PKCS12KDF",
          ]);
          const before = hex(salt);
          expect(
            hex(deriveKey(password, { hash, purpose, salt, iterations, length, native })),
          ).toBe(hex(theirs));
          expect(hex(salt)).toBe(before);
        }
      }
    }
  });

  it("tells no password from an empty one", () => {
    const options = {
      hash: "SHA-1",
      purpose: "key",
      salt: Uint8Array.of(1),
      iterations: 1,
      length: 8,
      native,
    } as const;
    expect(deriveKey(null, options)).not.toEqual(deriveKey("", options));
  });
});

describe("RC2", () => {
  const hex = (text: string) => bytes(Buffer.from(text, "hex"));
  // node:crypto has no RC2, and the command line has it in its legacy provider.
  const openssl = (cipher: string, key: Uint8Array, iv: Uint8Array, data: Uint8Array) =>
    bytes(
      execFileSync(
        "openssl",
        [
          "enc",
          `-${cipher}`,
          "-K",
          Buffer.from(key).toString("hex"),
          "-iv",
          Buffer.from(iv).toString("hex"),
          "-provider",
          "legacy",
          "-provider",
          "default",
        ],
        { input: data },
      ),
    );

  it.each([
    ["ffffffffffffffff", "ffffffffffffffff", "278b27e42e2f0d49"],
    ["3000000000000000", "1000000000000001", "30649edf9be7d2c2"],
    ["88bca90e90875a7f0f79c384627bafb2", "0000000000000000", "2269552ab0f85ca6"],
  ])("reads the example of RFC 2268 with the key %s", (key, plain, encrypted) => {
    // The examples have no padding, so choose the `iv` that turns their block into one that is all padding.
    const iv = hex(plain).map((byte) => byte ^ 8);
    expect(decryptRc2(hex(key), iv, hex(encrypted))).toEqual(new Uint8Array());
    iv[0]! ^= 1;
    expect(decryptRc2(hex(key), iv, hex(encrypted))).toBeUndefined();
  });

  it.each([
    ["rc2-40-cbc", 5],
    ["rc2-64-cbc", 8],
    ["rc2-cbc", 16],
  ] as const)("reads what OpenSSL encrypts with %s", (cipher, size) => {
    for (const length of [0, 1, 7, 8, 9, 100, 1300]) {
      const [key, iv, data] = [
        bytes(randomBytes(size)),
        bytes(randomBytes(8)),
        bytes(randomBytes(length)),
      ];
      const encrypted = openssl(cipher, key, iv, data);
      const before = encrypted.slice();
      expect(decryptRc2(key, iv, encrypted)).toEqual(data);
      expect(encrypted).toEqual(before);
    }
  });

  it("refuses data of a wrong length", () => {
    for (const length of [0, 7, 9])
      expect(
        decryptRc2(new Uint8Array(5), new Uint8Array(8), new Uint8Array(length)),
      ).toBeUndefined();
  });
});
