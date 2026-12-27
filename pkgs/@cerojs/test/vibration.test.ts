// @vitest-environment happy-dom
import { afterEach, describe, expect, it, vi } from "vite-plus/test";
import { vibrate, type Feeling } from "cerojs/browser/vibration";

const device = (vibrate: unknown) =>
  Object.defineProperty(navigator, "vibrate", { configurable: true, value: vibrate });
afterEach(() => {
  vibrate(0);
  vi.useRealTimers();
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
  delete (HTMLInputElement.prototype as { switch?: unknown }).switch;
  device(undefined);
});

it("gives the browser the pattern", () => {
  const native = vi.fn(() => true);
  device(native);
  for (const what of ["success", 200, [100, 50, 100], 0, []] as const) vibrate(what);
  expect(native.mock.calls).toEqual([[[20, 60, 40]], [[200]], [[100, 50, 100]], [[0]], [[]]]);
});

it("does nothing for what is not a pattern", () => {
  const native = vi.fn(() => true);
  device(native);
  const bad: unknown[] = [
    "loud" as Feeling,
    -1,
    Number.NaN,
    [10, Infinity],
    "constructor",
    null,
    undefined,
    {},
  ];
  for (const what of bad) vibrate(what as Feeling);
  expect(native).not.toHaveBeenCalled();
});

it("does nothing on a server, or in a browser that cannot", () => {
  const create = vi.spyOn(document.head, "append");
  vibrate("success");
  expect(create).not.toHaveBeenCalled();
  vi.stubGlobal("document", undefined);
  expect(() => vibrate("success")).not.toThrow();
});

describe("on an iPhone", () => {
  /** Counts the switches that change, which is what the user feels. */
  function iphone() {
    vi.useFakeTimers();
    (HTMLInputElement.prototype as { switch?: boolean }).switch = false;
    let taps = 0;
    const append = document.head.append.bind(document.head);
    vi.spyOn(document.head, "append").mockImplementation((...nodes) => {
      append(...nodes);
      const input = (nodes[0] as HTMLElement).querySelector("input")!;
      expect(input.hasAttribute("switch")).toBe(true);
      input.addEventListener("change", () => taps++);
    });
    return () => taps;
  }

  it("taps once for each time on, the first at once", () => {
    const taps = iphone();
    vibrate("error"); // 40 on, 40 off, 40 on, 40 off, 60 on
    expect(taps()).toBe(1);
    vi.advanceTimersByTime(79);
    expect(taps()).toBe(1);
    vi.advanceTimersByTime(1);
    expect(taps()).toBe(2);
    vi.advanceTimersByTime(1_000);
    expect(taps()).toBe(3);
    vibrate([0, 100, 20]);
    expect(taps()).toBe(3);
    vi.advanceTimersByTime(100);
    expect(taps()).toBe(4);
  });

  it("a new one takes the place of the last, and 0 stops it", () => {
    const taps = iphone();
    vibrate("error");
    vibrate("tap");
    vi.advanceTimersByTime(1_000);
    expect(taps()).toBe(2);
    vibrate("error");
    vibrate(0);
    vi.advanceTimersByTime(1_000);
    expect(taps()).toBe(3);
  });

  it("leaves nothing in the page, which does not notice", () => {
    const taps = iphone();
    const noticed = vi.fn();
    for (const type of ["click", "input", "change"]) document.addEventListener(type, noticed);
    const before = document.documentElement.outerHTML;
    vibrate("success");
    vi.advanceTimersByTime(1_000);
    expect(taps()).toBe(2);
    expect(noticed).not.toHaveBeenCalled();
    expect(document.documentElement.outerHTML).toBe(before);
    for (const type of ["click", "input", "change"]) document.removeEventListener(type, noticed);
  });
});
