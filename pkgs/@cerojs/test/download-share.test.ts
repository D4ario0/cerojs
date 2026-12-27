import { afterEach, beforeEach, describe, expect, expectTypeOf, it, vi } from "vite-plus/test";
import { Result, TaggedError, type AsyncResult } from "cerojs";
import { download, type DownloadUnavailable } from "cerojs/browser/download";
import { share, type ShareCancelled, type ShareUnavailable } from "cerojs/browser/share";
import { Zip } from "cerojs/encoding";
import { Stream } from "cerojs/stream";
import { expectError, expectOk } from "cerojs/testing";

afterEach(() => {
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
  vi.useRealTimers();
});

describe("download", () => {
  const saved: { name: string; blob: Blob; attached: boolean }[] = [];
  const links = new Set<object>();
  const blobs = new Map<string, Blob>();

  beforeEach(() => {
    vi.useFakeTimers();
    saved.length = 0;
    vi.stubGlobal("document", {
      body: { append: (link: object) => links.add(link) },
      createElement: () => ({
        href: "",
        download: "",
        click() {
          saved.push({
            name: this.download,
            blob: blobs.get(this.href)!,
            attached: links.has(this),
          });
        },
        remove() {
          links.delete(this);
        },
      }),
    });
    vi.spyOn(URL, "createObjectURL").mockImplementation((blob) => {
      const url = `blob:${blobs.size}`;
      blobs.set(url, blob as Blob);
      return url;
    });
    vi.spyOn(URL, "revokeObjectURL").mockImplementation((url) => void blobs.delete(url));
  });

  it("saves text, bytes and blobs, and cleans up", async () => {
    expectTypeOf(download("a.csv", "a,é")).toEqualTypeOf<Result<void, DownloadUnavailable>>();
    download("b.bin", Uint8Array.of(1, 2));
    download("c.png", new Blob(["img"], { type: "image/png" }));
    expect(saved.map(({ name, attached }) => [name, attached])).toEqual([
      ["a.csv", true],
      ["b.bin", true],
      ["c.png", true],
    ]);
    expect(await saved[0]!.blob.text()).toBe("a,é");
    expect(await saved[1]!.blob.bytes()).toEqual(Uint8Array.of(1, 2));
    expect(saved[2]!.blob.type).toBe("application/octet-stream");
    expect(links.size).toBe(0);
    expect(blobs.size).toBe(3);
    vi.runAllTimers();
    expect(blobs.size).toBe(0);
  });

  it("reads a stream first, and gives its failure", async () => {
    vi.useRealTimers();
    const zipped = download("all.zip", Zip.write([{ path: "a.txt", content: "hello" }]));
    expectTypeOf(zipped).toEqualTypeOf<AsyncResult<void, Zip.ZipError | DownloadUnavailable>>();
    await expectOk(zipped);
    const [file] = expectOk(Zip.read(await saved[0]!.blob.bytes()));
    expect([saved[0]!.name, file!.path]).toEqual(["all.zip", "a.txt"]);

    class Boom extends TaggedError("Boom") {}
    await expectError(
      download(
        "bad",
        Stream.from([1]).map(() => Boom.fail() as Result<Uint8Array<ArrayBuffer>, Boom>),
      ),
      "Boom",
    );
    expect(saved).toHaveLength(1);
  });

  it("is unavailable on a server", async () => {
    vi.stubGlobal("document", undefined);
    expectError(download("a", "b"), "DownloadUnavailable");
    await expectError(download("a", Stream.from([new Uint8Array(1)])), "DownloadUnavailable");
  });
});

describe("share", () => {
  const link = { title: "Invoice", url: "https://a.test/1" };
  const browser = (share: () => Promise<void>, canShare?: (what: unknown) => boolean) => {
    const open = vi.fn(share);
    vi.stubGlobal("navigator", { share: open, ...(canShare && { canShare }) });
    return open;
  };
  const refuse = (name: string) => () => Promise.reject(new DOMException(name, name));

  it("opens the menu in the same turn as the click", async () => {
    const open = browser(
      async () => {},
      () => true,
    );
    const shared = share(link);
    expect(open).toHaveBeenCalledExactlyOnceWith(link);
    expectTypeOf(shared).toEqualTypeOf<AsyncResult<void, ShareCancelled | ShareUnavailable>>();
    await expectOk(shared);
  });

  it("tells a closed menu from one that did not open", async () => {
    browser(refuse("AbortError"), () => true);
    await expectError(share(link), "ShareCancelled");
    for (const name of ["NotAllowedError", "InvalidStateError", "DataError"]) {
      browser(refuse(name), () => true);
      expect((await expectError(share(link), "ShareUnavailable")).cause).toMatchObject({ name });
    }
  });

  it("does not try what the browser cannot do", async () => {
    vi.stubGlobal("navigator", {});
    await expectError(share(link), "ShareUnavailable");
    vi.stubGlobal("navigator", undefined);
    await expectError(share(link), "ShareUnavailable");

    const files = [new File(["x"], "a.xyz")];
    const refused = browser(
      async () => {},
      () => false,
    );
    await expectError(share({ files }), "ShareUnavailable");
    expect(refused).not.toHaveBeenCalled();

    const old = browser(async () => {});
    await expectError(share({ files }), "ShareUnavailable");
    await expectOk(share(link));
    expect(old).toHaveBeenCalledOnce();
  });
});
