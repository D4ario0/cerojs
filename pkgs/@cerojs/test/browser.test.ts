import { afterEach, beforeEach, describe, expect, expectTypeOf, it, vi } from "vite-plus/test";
import type { Ref } from "cerojs/state";
import { expectError, expectOk } from "cerojs/testing";

/** A page with its storage. Loads the module again, as each page does. */
async function openPage(
  saved: Record<string, string> = {},
  fail: { read?: boolean; write?: boolean } = {},
) {
  const items = new Map(Object.entries(saved));
  const session = new Map<string, string>();
  const storage = (items: Map<string, string>) => ({
    getItem: (key: string) => {
      if (fail.read) throw new DOMException("blocked", "SecurityError");
      return items.get(key) ?? null;
    },
    setItem: (key: string, text: string) => {
      if (fail.write) throw new DOMException("full", "QuotaExceededError");
      items.set(key, text);
    },
    removeItem: (key: string) => void items.delete(key),
  });
  const page = Object.assign(new EventTarget(), {
    localStorage: storage(items),
    sessionStorage: storage(session),
  });
  vi.stubGlobal("window", page);
  vi.resetModules();
  const { stored } = await import("cerojs/browser/storage");
  const otherTab = (
    key: string | null,
    newValue: string | null,
    storageArea: object = page.localStorage,
  ) => page.dispatchEvent(Object.assign(new Event("storage"), { key, newValue, storageArea }));
  return { stored, items, session, page, otherTab };
}

afterEach(() => vi.unstubAllGlobals());

describe("stored", () => {
  it("starts with what was saved, or the initial value", async () => {
    const { stored } = await openPage({ a: '"saved"', b: "not json", c: '{"x":1}' });
    expect(stored("a", "initial").get()).toBe("saved");
    expect(stored("b", "initial").get()).toBe("initial");
    expect(stored("c", { x: 0 }).get()).toEqual({ x: 1 });
    expect(stored("d", 7).get()).toBe(7);
  });

  it("saves what you set, tells who listens, and removes undefined", async () => {
    const { stored, items } = await openPage();
    const cart = stored<{ items: number } | undefined>("cart", { items: 0 });
    const seen: unknown[] = [];
    cart.map((value) => value?.items).subscribe((value) => seen.push(value));
    cart.set({ items: 1 });
    cart.update((value) => ({ items: value!.items + 1 }));
    expect(items.get("cart")).toBe('{"items":2}');
    cart.set(undefined);
    expect(items.has("cart")).toBe(false);
    expect(seen).toEqual([0, 1, 2, undefined]);
  });

  it("gives the same Ref for the same key", async () => {
    const { stored } = await openPage();
    const [one, two] = [stored("k", 0), stored("k", 0)];
    expect(one).toBe(two);
    expect(stored("other", 0)).not.toBe(one);
  });

  it("follows the other tabs", async () => {
    const { stored, otherTab } = await openPage({ k: "1" });
    const [ref, other] = [stored("k", 0), stored("other", 5)];
    const seen: number[] = [];
    ref.subscribe((value) => seen.push(value));
    otherTab("k", "2");
    otherTab("unknown", "3");
    otherTab("k", null);
    otherTab("k", "4");
    otherTab(null, null);
    expect(seen).toEqual([1, 2, 0, 4, 0]);
    expect(other.get()).toBe(5);
  });

  it("with session, saves in sessionStorage, apart from the same key in localStorage", async () => {
    const { stored, items, session, page, otherTab } = await openPage({ k: "1" });
    const [lasting, tab] = [stored("k", 0), stored("k", 0, { session: true })];
    expect([lasting.get(), tab.get()]).toEqual([1, 0]);
    tab.set(5);
    expect([items.get("k"), session.get("k")]).toEqual(["1", "5"]);
    expect(stored("k", 0, { session: true })).toBe(tab);

    // An iframe of this tab changes one or the other
    otherTab("k", "6", page.sessionStorage);
    expect([lasting.get(), tab.get()]).toEqual([1, 6]);
    otherTab("k", "2");
    expect([lasting.get(), tab.get()]).toEqual([2, 6]);
    otherTab(null, null, page.sessionStorage);
    expect([lasting.get(), tab.get()]).toEqual([2, 0]);
  });

  it("works in memory when storage is blocked or full", async () => {
    for (const fail of [{ read: true, write: true }, { write: true }]) {
      const { stored } = await openPage({}, fail);
      const ref = stored("k", 0);
      ref.set(1);
      expect(ref.get()).toBe(1);
      expect(stored("k", 0).get()).toBe(1);
    }
  });

  it("on a server, keeps nothing and shares nothing", async () => {
    vi.resetModules();
    const { stored } = await import("cerojs/browser/storage");
    const one = stored("k", 0);
    one.set(1);
    expect(one.get()).toBe(1);
    expect(stored("k", 0).get()).toBe(0);
  });

  it("keeps a value with no JSON form in memory only, and takes the type from the initial value", async () => {
    const { stored, items } = await openPage();
    const value = stored<unknown>("k", null);
    value.set("old");
    value.set(1n);
    expect(value.get()).toBe(1n);
    expect(items.has("k")).toBe(false);
    expectTypeOf(stored("k", "")).toEqualTypeOf<Ref.Ref<string>>();
    expectTypeOf(stored<"a" | "b">("k", "a")).toEqualTypeOf<Ref.Ref<"a" | "b">>();
  });
});

describe("Clipboard", () => {
  let Clipboard: typeof import("cerojs/browser/clipboard");
  beforeEach(async () => (Clipboard = await import("cerojs/browser/clipboard")));

  it("copies, or says that it did not", async () => {
    const writeText = vi.fn(async (_text: string) => {});
    vi.stubGlobal("navigator", { clipboard: { writeText } });
    await expectOk(Clipboard.copy("hi"));
    expect(writeText).toHaveBeenCalledExactlyOnceWith("hi");

    const refused = new DOMException("no", "NotAllowedError");
    vi.stubGlobal("navigator", { clipboard: { writeText: () => Promise.reject(refused) } });
    expect((await expectError(Clipboard.copy("hi"), "ClipboardError")).cause).toBe(refused);
    vi.stubGlobal("navigator", {});
    await expectError(Clipboard.copy("hi"), "ClipboardError");
  });

  it("copier says so for a moment, starts over on a second copy, and stays false on a failure", async () => {
    vi.useFakeTimers();
    try {
      const writeText = vi.fn(async (_text: string) => {});
      vi.stubGlobal("navigator", { clipboard: { writeText } });
      const { copied, copy } = Clipboard.copier(1_000);
      const seen: boolean[] = [];
      copied.subscribe((value) => seen.push(value));
      await expectOk(copy("a"));
      vi.advanceTimersByTime(900);
      await expectOk(copy("b"));
      vi.advanceTimersByTime(900);
      expect(copied.get()).toBe(true);
      vi.advanceTimersByTime(100);
      expect(seen).toEqual([false, true, false]);
      writeText.mockRejectedValueOnce(new DOMException("no", "NotAllowedError"));
      await expectError(copy("c"), "ClipboardError");
      expect(copied.get()).toBe(false);
    } finally {
      vi.useRealTimers();
    }
  });
});
