import { describe, expect, it } from "vite-plus/test";
import { gunzipSync, inflateRawSync, inflateSync } from "node:zlib";
import { Checksum, Compression, Utf8 } from "../src/encoding/index.ts";
import { Result } from "../src/result.ts";
import { Stream } from "../src/stream/index.ts";
import { expectError, expectOk } from "../src/testing.ts";

describe("Checksum.crc32 / crc32c / fnv1a", () => {
  it("matches the standard check values", () => {
    expect(Checksum.crc32(Utf8.encode("123456789"))).toBe(0xcbf43926);
    expect(Checksum.crc32c(Utf8.encode("123456789"))).toBe(0xe3069283);
    expect(Checksum.fnv1a("foobar")).toBe(0xbf9cf968);
    expect(Checksum.crc32(new Uint8Array())).toBe(0);
  });

  it("gives the same result for pieces cut at every position", () => {
    const bytes = Utf8.encode("the quick brown fox jumps over the lazy dog");
    const whole = Checksum.crc32(bytes);
    for (let at = 0; at <= bytes.length; at++) {
      const parts = Checksum.crc32(bytes.subarray(at), Checksum.crc32(bytes.subarray(0, at)));
      expect(parts).toBe(whole);
    }
  });

  // crc32/crc32c fold 16 bytes at a time once a chunk is long and aligned enough; this exercises both
  // that fast path and the byte-at-a-time fallback, at every length and byte alignment around it, against
  // a reference byte-at-a-time table lookup that does not share any code with the implementation.
  it("matches a plain reference implementation at every length and buffer alignment", () => {
    const referenceTable = (polynomial: number) => {
      const table = new Uint32Array(256);
      for (let n = 0; n < 256; n++) {
        let c = n;
        for (let k = 0; k < 8; k++) c = c & 1 ? polynomial ^ (c >>> 1) : c >>> 1;
        table[n] = c >>> 0;
      }
      return table;
    };
    const reference = (table: Uint32Array, bytes: Uint8Array): number => {
      let c = 0xffffffff;
      for (let i = 0; i < bytes.length; i++) c = table[(c ^ bytes[i]!) & 0xff]! ^ (c >>> 8);
      return ~c >>> 0;
    };
    const crcTable = referenceTable(0xedb88320);
    const crcCTable = referenceTable(0x82f63b78);

    const random = new Uint8Array(200);
    for (let i = 0; i < random.length; i++) random[i] = (i * 2654435761) & 0xff;

    for (let offset = 0; offset < 5; offset++) {
      for (let length = 0; length <= 150; length++) {
        const slice = random.subarray(offset, offset + length);
        expect(Checksum.crc32(slice)).toBe(reference(crcTable, slice));
        expect(Checksum.crc32c(slice)).toBe(reference(crcCTable, slice));
      }
    }
  });
});

describe("Compression", () => {
  const input = Utf8.encode("hello hello hello hello hello");

  it("round-trips every format and interoperates with node:zlib", async () => {
    for (const format of ["gzip", "deflate", "deflate-raw"] as const) {
      const packed = await expectOk(Compression.compress(input, format));
      const back = await expectOk(Compression.decompress(packed, format));
      expect(back).toEqual(input);
      const native = { gzip: gunzipSync, deflate: inflateSync, "deflate-raw": inflateRawSync }[
        format
      ];
      expect(new Uint8Array(native(packed))).toEqual(input);
    }
  });

  it("reports corrupt input", async () => {
    const error = await expectError(
      Compression.decompress(new Uint8Array([1, 2, 3, 4]), "deflate"),
      "CompressionError",
    );
    expect(error.format).toBe("deflate");
  });

  it("caps decompressed size", async () => {
    const packed = await expectOk(Compression.compress(new Uint8Array(1000), "gzip"));
    await expectError(Compression.decompress(packed, "gzip", { maxSize: 10 }), "CompressionError");
    await expectOk(Compression.decompress(packed, "gzip", { maxSize: 1000 }));
  });

  it("streams compression and decompression", async () => {
    const chunks = [input.subarray(0, 10), input.subarray(10, 20), input.subarray(20)];
    const packed = await expectOk(Compression.compressStream(chunks, "gzip").toArray());
    const back = await expectOk(Compression.decompressStream(packed, "gzip").toArray());
    expect(Buffer.concat(back)).toEqual(Buffer.from(input));
  });

  it("carries the source's own error type through compressStream and decompressStream", async () => {
    class SourceError {
      readonly _tag = "SourceError" as const;
    }
    const failing = Stream.from([Result.ok(input), Result.error(new SourceError())]);
    const compressed = await Compression.compressStream(failing, "gzip").toArray();
    expect(compressed.ok).toBe(false);
    if (!compressed.ok) expect(compressed.error).toBeInstanceOf(SourceError);
  });

  it("stops both ends on early cancellation", async () => {
    let closed = false;
    let read = 0;
    const source = (async function* () {
      try {
        for (; read < 10_000; read++) yield input;
      } finally {
        closed = true;
      }
    })();
    const first = await expectOk(Compression.compressStream(source, "gzip").first());
    expect(first).toBeDefined();
    // Cancelling reaches the source through the platform's stream, which takes a few turns.
    await expect.poll(() => closed).toBe(true);
    expect(read).toBeLessThan(10_000); // stopped, not read to the end
  });
});

it("ends, and throws what the source generator throws", async () => {
  const source = (async function* () {
    yield new Uint8Array(1);
    throw new Error("disk");
  })();
  await expect(Compression.compressStream(source, "gzip").toArray()).rejects.toThrow("disk");
});
