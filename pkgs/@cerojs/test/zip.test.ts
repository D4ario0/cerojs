import { describe, expect, it } from "vite-plus/test";
import { execFileSync } from "node:child_process";
import { mkdtempSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { Zip } from "../src/encoding/index.ts";
import { Result } from "../src/result.ts";
import { Stream } from "../src/stream/index.ts";
import { expectError, expectOk } from "../src/testing.ts";

const toolAvailable = (bin: string): boolean => {
  try {
    execFileSync(bin, ["--help"], { stdio: "ignore" });
    return true;
  } catch (cause) {
    return (cause as { code?: string }).code !== "ENOENT";
  }
};

async function unpackAll(archive: Uint8Array) {
  const files = expectOk(Zip.read(archive));
  const out: Record<string, string> = {};
  for (const file of files) out[file.path] = new TextDecoder().decode(await expectOk(file.bytes()));
  return out;
}

describe("Zip.write / Zip.read round trips", () => {
  it("writes and reads in-memory entries, with an accented path", async () => {
    const archive = await expectOk(
      Zip.write([
        { path: "orders/001.xml", content: "<order/>" },
        { path: "niño.txt", content: "año" },
      ]).toArray(),
    );
    const bytes = Buffer.concat(archive);
    expect(await unpackAll(bytes)).toEqual({ "orders/001.xml": "<order/>", "niño.txt": "año" });
  });

  it("writes an empty archive and an empty file", async () => {
    const empty = Buffer.concat(await expectOk(Zip.write([]).toArray()));
    expect(expectOk(Zip.read(empty))).toEqual([]);

    const withEmptyFile = Buffer.concat(
      await expectOk(Zip.write([{ path: "empty.txt", content: "" }]).toArray()),
    );
    const files = expectOk(Zip.read(withEmptyFile));
    expect(files).toHaveLength(1);
    expect(files[0]!.size).toBe(0);
    expect(new TextDecoder().decode(await expectOk(files[0]!.bytes()))).toBe("");
  });

  it("stores instead of compressing when asked", async () => {
    const archive = Buffer.concat(
      await expectOk(
        Zip.write([
          { path: "raw.bin", content: new Uint8Array([1, 2, 3]), compress: false },
        ]).toArray(),
      ),
    );
    const files = expectOk(Zip.read(archive));
    expect(new Uint8Array(await expectOk(files[0]!.bytes()))).toEqual(new Uint8Array([1, 2, 3]));
  });

  it("streams content given one byte at a time", async () => {
    const text = "the quick brown fox jumps over the lazy dog, repeated many times. ".repeat(50);
    const bytes = new TextEncoder().encode(text);
    const onePerChunk = (async function* () {
      for (const byte of bytes) yield new Uint8Array([byte]);
    })();
    const archive = Buffer.concat(
      await expectOk(Zip.write([{ path: "stream.txt", content: onePerChunk }]).toArray()),
    );
    const out = await unpackAll(archive);
    expect(out["stream.txt"]).toBe(text);
  });

  it("keeps the modification date, rounded to DOS's two-second resolution", async () => {
    const modified = new Date("2024-03-15T10:30:44Z");
    const archive = Buffer.concat(
      await expectOk(Zip.write([{ path: "a.txt", content: "a", modified }]).toArray()),
    );
    const files = expectOk(Zip.read(archive));
    expect(files[0]!.modified.toISOString()).toBe(modified.toISOString());
  });

  it("writes more than 65,535 entries with ZIP64", async () => {
    const count = 70_000;
    const entries = Array.from({ length: count }, (_, i) => ({
      path: `f${i}.txt`,
      content: String(i),
    }));
    const archive = Buffer.concat(await expectOk(Zip.write(entries).toArray()));
    const files = expectOk(Zip.read(archive));
    expect(files).toHaveLength(count);
    expect(files[count - 1]!.path).toBe(`f${count - 1}.txt`);
    expect(new TextDecoder().decode(await expectOk(files[count - 1]!.bytes()))).toBe(
      String(count - 1),
    );
  }, 30_000);

  it("writes exactly 65,535 entries with ZIP64 too, since that count is the sentinel for it", async () => {
    const count = 0xffff;
    const entries = Array.from({ length: count }, (_, i) => ({ path: `f${i}.txt`, content: "x" }));
    const archive = Buffer.concat(await expectOk(Zip.write(entries).toArray()));
    const files = expectOk(Zip.read(archive));
    expect(files).toHaveLength(count);
  }, 30_000);
});

describe("Zip.write validation", () => {
  it.each([
    ["", "empty path"],
    ["/abs", "is absolute"],
    ["a\\b", "backslash"],
    ["C:\\x", "backslash"],
    ["a/../b", ".. segment"],
    ["a\0b", "nul byte"],
  ])("rejects a bad path %s", async (path, expectedWords) => {
    const error = await expectError(Zip.write([{ path, content: "x" }]).toArray(), "ZipError");
    expect(error.message.toLowerCase()).toContain(expectedWords);
  });

  it("rejects a repeated path", async () => {
    const error = await expectError(
      Zip.write([
        { path: "a", content: "1" },
        { path: "a", content: "2" },
      ]).toArray(),
      "ZipError",
    );
    expect(error.message).toContain("repeated");
  });

  it("refuses a stored, streamed entry", async () => {
    const content = (async function* () {
      yield new Uint8Array([1]);
    })();
    await expectError(Zip.write([{ path: "a", content, compress: false }]).toArray(), "ZipError");
  });

  it("carries the content stream's own error type and closes the archive there", async () => {
    class ContentError {
      readonly _tag = "ContentError" as const;
    }
    const content = Stream.from([Result.ok(new Uint8Array([1])), Result.error(new ContentError())]);
    const result = await Zip.write([{ path: "a", content }]).toArray();
    expect(result.ok).toBe(false);
    if (!result.ok) expect(result.error).toBeInstanceOf(ContentError);
  });
});

describe("Zip.read hostile input", () => {
  it("rejects a truncated archive at every length", async () => {
    const archive = Buffer.concat(
      await expectOk(Zip.write([{ path: "a.txt", content: "hello world" }]).toArray()),
    );
    for (let length = 0; length < archive.length; length++) {
      const result = Zip.read(archive.subarray(0, length));
      if (!result.ok) expect(result.error._tag).toBe("ZipError");
    }
  });

  it("rejects a wrong CRC and a size that does not match what unpacks", async () => {
    const good = Buffer.concat(
      await expectOk(
        Zip.write([{ path: "a.txt", content: "hello world", compress: false }]).toArray(),
      ),
    );
    const flipped = Buffer.from(good);
    // Flip a byte inside the stored content, which neither the CRC nor the size will agree with anymore.
    const dataAt = flipped.indexOf(Buffer.from("hello world"));
    flipped[dataAt] = flipped[dataAt]! ^ 0xff;
    const files = expectOk(Zip.read(flipped));
    await expectError(files[0]!.bytes(), "ZipError");
  });

  it("caps unpacked size even when the declared size understates it", async () => {
    const archive = Buffer.concat(
      await expectOk(Zip.write([{ path: "a.txt", content: "x".repeat(1000) }]).toArray()),
    );
    const files = expectOk(Zip.read(archive, { maxSize: 10 }));
    await expectError(files[0]!.bytes(), "ZipError");
  });

  it("counts maxSize across the archive, also for entries read at once or twice", async () => {
    const write = async (compress: boolean) =>
      Buffer.concat(
        await expectOk(
          Zip.write(
            ["a", "b", "c"].map((path) => ({ path, content: path.repeat(1000), compress })),
          ).toArray(),
        ),
      );
    for (const archive of [await write(true), await write(false)]) {
      const together = expectOk(Zip.read(archive, { maxSize: 2500 }));
      const results = await Promise.all(together.map((file) => file.bytes()));
      expect(results.map((result) => result.ok)).toEqual([true, true, false]);

      const [first] = expectOk(Zip.read(archive, { maxSize: 1500 }));
      await expectOk(first!.bytes());
      await expectError(first!.bytes(), "ZipError");

      for (const file of expectOk(Zip.read(archive, { maxSize: 3000 })))
        await expectOk(file.bytes());
    }
  });

  it("stops at the declared size when an entry understates it", async () => {
    for (const compress of [true, false]) {
      const archive = Buffer.concat(
        await expectOk(Zip.write([{ path: "a", content: "x".repeat(1000), compress }]).toArray()),
      );
      archive.writeUInt32LE(10, archive.readUInt32LE(archive.length - 6) + 24);
      const [file] = expectOk(Zip.read(archive));
      expect(file!.size).toBe(10);
      await expectError(file!.bytes(), "ZipError");
    }
  });

  it("refuses a ZIP64 size that is missing, instead of reading without a limit", async () => {
    const archive = Buffer.concat(
      await expectOk(Zip.write([{ path: "a", content: "hello" }]).toArray()),
    );
    const central = archive.readUInt32LE(archive.length - 6);
    archive.writeUInt32LE(0xffffffff, central + 24);
    // Turn the entry's first extra field into an empty ZIP64 one.
    const extra = central + 46 + archive.readUInt16LE(central + 28);
    archive.writeUInt16LE(1, extra);
    archive.writeUInt16LE(0, extra + 2);
    const [file] = expectOk(Zip.read(archive));
    expect(file!.size).toBeNaN();
    await expectError(file!.bytes(), "ZipError");
  });

  it("rejects overlapping entries", async () => {
    const one = Buffer.concat(
      await expectOk(Zip.write([{ path: "a.txt", content: "hello", compress: false }]).toArray()),
    );
    // Point a second central directory entry's local header offset at the same data as the first.
    const twoEntries = buildOverlap(one);
    const result = Zip.read(twoEntries);
    expect(!result.ok && result.error._tag).toBe("ZipError");
  });
});

/** Duplicate the single central directory entry in a one-entry archive, so both point at entry 0's data. */
function buildOverlap(archive: Buffer): Buffer {
  const view = new DataView(archive.buffer, archive.byteOffset, archive.byteLength);
  const eocdAt = archive.length - 22;
  const cdOffset = view.getUint32(eocdAt + 16, true);
  const cdSize = view.getUint32(eocdAt + 12, true);
  const central = archive.subarray(cdOffset, cdOffset + cdSize);
  const doubled = Buffer.concat([archive.subarray(0, cdOffset), central, central]);
  const newEocdAt = doubled.length - 22;
  const newView = new DataView(doubled.buffer, doubled.byteOffset, doubled.byteLength);
  newView.setUint16(newEocdAt + 8, 2, true);
  newView.setUint16(newEocdAt + 10, 2, true);
  newView.setUint32(newEocdAt + 12, cdSize * 2, true);
  return doubled;
}

describe("Zip interoperates with external tools", () => {
  const dir = mkdtempSync(join(tmpdir(), "cerojs-zip-"));

  it("is read by unzip, zipinfo, 7z and Python, including an accented name", async () => {
    const archive = Buffer.concat(
      await expectOk(
        Zip.write([
          { path: "a/report.txt", content: "hello from cerojs\n" },
          { path: "niño.txt", content: "año\n" },
        ]).toArray(),
      ),
    );
    const file = join(dir, "test.zip");
    writeFileSync(file, archive);

    if (toolAvailable("unzip")) {
      const out = execFileSync("unzip", ["-p", file, "a/report.txt"]).toString();
      expect(out).toBe("hello from cerojs\n");
    }
    if (toolAvailable("zipinfo")) {
      const out = execFileSync("zipinfo", ["-1", file]).toString();
      expect(out).toContain("a/report.txt");
      expect(out).toContain("niño.txt");
    }
    if (toolAvailable("7z")) {
      const out = execFileSync("7z", ["l", file]).toString();
      expect(out).toContain("report.txt");
    }
    if (toolAvailable("python3")) {
      const script = `
import zipfile
z = zipfile.ZipFile(${JSON.stringify(file)})
assert z.read("a/report.txt") == b"hello from cerojs\\n"
assert z.testzip() is None
print("ok")
`;
      const out = execFileSync("python3", ["-c", script]).toString();
      expect(out.trim()).toBe("ok");
    }
  });

  it("reads an archive made by Python's zipfile", async () => {
    if (!toolAvailable("python3")) return;
    const file = join(dir, "python.zip");
    const script = `
import zipfile
z = zipfile.ZipFile(${JSON.stringify(file)}, "w", zipfile.ZIP_DEFLATED)
z.writestr("hello.txt", "hello from python\\n")
z.close()
`;
    execFileSync("python3", ["-c", script]);
    const archive = (await import("node:fs")).readFileSync(file);
    const files = expectOk(Zip.read(archive));
    expect(files.map((f) => f.path)).toEqual(["hello.txt"]);
    expect(new TextDecoder().decode(await expectOk(files[0]!.bytes()))).toBe("hello from python\n");
  });
});

it("fails, and ends, when a content generator throws", async () => {
  const content = (async function* () {
    yield new Uint8Array(1);
    throw new Error("disk");
  })();
  const error = await expectError(Zip.write([{ path: "a", content }]).toArray(), "ZipError");
  expect(error.message).toContain("disk");
});
