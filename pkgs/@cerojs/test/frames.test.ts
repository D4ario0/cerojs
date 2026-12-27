import { afterEach, beforeEach, expect, it, vi } from "vite-plus/test";
import type { Result } from "cerojs";
import { expectError, expectOk } from "cerojs/testing";
import { frames, type FramesOptions, type FramesError } from "cerojs/browser/camera";

let draw: ReturnType<typeof vi.fn>;
beforeEach(() => {
  draw = vi.fn();
  const context = {
    drawImage: draw,
    getImageData: (_x: number, _y: number, width: number, height: number) => ({ width, height }),
  };
  vi.stubGlobal("document", {
    createElement: () => ({ width: 300, height: 150, getContext: () => context }),
  });
  vi.useFakeTimers({ now: 0, toFake: ["performance"] });
});
afterEach(() => {
  vi.unstubAllGlobals();
  vi.useRealTimers();
});

const settle = () => new Promise<void>((resolve) => setImmediate(resolve));

/** A video of 60 pictures each second, which come when the test says. */
function video(videoWidth = 1280, videoHeight = 720) {
  const waiting = new Map<number, () => void>();
  let id = 0;
  const element = {
    videoWidth,
    videoHeight,
    requestVideoFrameCallback: (call: () => void) => (waiting.set(++id, call), id),
    cancelVideoFrameCallback: (which: number) => void waiting.delete(which),
  };
  return {
    waiting,
    element: element as typeof element & HTMLVideoElement,
    async play(pictures: number) {
      for (let i = 0; i < pictures; i++) {
        vi.advanceTimersByTime(1000 / 60);
        const calls = [...waiting.values()];
        waiting.clear();
        for (const call of calls) call();
        await settle();
      }
    },
  };
}

function follow(element: HTMLVideoElement, options: FramesOptions = {}) {
  const seen: ImageData[] = [];
  const done = (async () => {
    for await (const image of frames(element, options)) seen.push(expectOk(image));
  })();
  return { seen, done };
}

it("gives each picture, or as many each second as you say", async () => {
  for (const [perSecond, expected] of [
    [undefined, 60],
    [30, 30],
    [8, 8],
  ] as const) {
    const { element, play } = video();
    const { seen } = follow(element, { perSecond });
    await play(60);
    expect(Math.abs(seen.length - expected), `${perSecond}`).toBeLessThanOrEqual(1);
  }
});

it.each<[string, FramesOptions, [number, number, number, number], [number, number]]>([
  ["all of it", {}, [0, 0, 1280, 720], [1280, 720]],
  ["the center", { region: "center" }, [400, 120, 480, 480], [480, 480]],
  ["the center, smaller", { region: "center", maxSide: 400 }, [400, 120, 480, 480], [400, 400]],
  [
    "a strip",
    { region: { x: 0, y: 0.4, width: 1, height: 0.2 }, maxSide: 640 },
    [0, 288, 1280, 144],
    [640, 72],
  ],
  ["never larger", { maxSide: 5000 }, [0, 0, 1280, 720], [1280, 720]],
])("takes %s", async (_, options, from, [width, height]) => {
  const { element, play } = video();
  const { seen } = follow(element, options);
  await play(1);
  expect(seen).toEqual([{ width, height }]);
  expect(draw).toHaveBeenCalledWith(element, ...from, 0, 0, width, height);
});

it("waits for a video without a picture, and follows one that turns", async () => {
  const { element, play } = video(0, 0);
  const { seen } = follow(element);
  await play(3);
  expect(seen).toEqual([]);
  Object.assign(element, { videoWidth: 720, videoHeight: 1280 });
  await play(1);
  expect(seen).toEqual([{ width: 720, height: 1280 }]);
});

it("skips the pictures that arrive while you work", async () => {
  const { element, play, waiting } = video();
  const pictures = frames(element);
  const first = pictures.next();
  await play(1);
  await first;
  await play(5);
  expect(waiting.size).toBe(0);
  expect(draw).toHaveBeenCalledTimes(1);
});

it("ends with its signal, also while it waits", async () => {
  const { element, play, waiting } = video();
  const stop = new AbortController();
  const { seen, done } = follow(element, { signal: stop.signal });
  await play(2);
  expect(waiting.size).toBe(1);
  stop.abort();
  await done;
  expect(waiting.size).toBe(0);
  expect(seen).toHaveLength(2);
  await follow(element, { signal: stop.signal }).done; // already over
});

it("follows the screen in browsers that do not tell of each picture", async () => {
  const calls: (() => void)[] = [];
  vi.stubGlobal("requestAnimationFrame", (call: () => void) => calls.push(call));
  const cancel = vi.fn();
  vi.stubGlobal("cancelAnimationFrame", cancel);
  const stop = new AbortController();
  const { seen, done } = follow({ videoWidth: 10, videoHeight: 10 } as HTMLVideoElement, {
    signal: stop.signal,
  });
  await settle();
  calls.shift()!();
  await settle();
  expect(seen).toHaveLength(1);
  stop.abort();
  await done;
  expect(cancel).toHaveBeenCalled();
});

it("fails for options that make no sense", async () => {
  for (const options of [
    { perSecond: 0 },
    { perSecond: NaN },
    { maxSide: 0 },
    { region: { x: 0.5, y: 0, width: 0.6, height: 1 } },
    { region: { x: -0.1, y: 0, width: 1, height: 1 } },
    { region: { x: 0, y: 0, width: 0, height: 1 } },
  ]) {
    const seen: Result<ImageData, FramesError>[] = [];
    for await (const image of frames(video().element, options)) seen.push(image);
    expect(seen).toHaveLength(1);
    expectError(seen[0]!, "FramesError");
  }
});

it("fails when the browser does not give the pixels, as of a video of another site", async () => {
  const cause = new DOMException("tainted", "SecurityError");
  draw.mockImplementationOnce(() => {
    throw cause;
  });
  const { element, play } = video();
  const pictures = frames(element);
  const first = pictures.next();
  await play(1);
  expect(expectError((await first).value!, "FramesError").cause).toBe(cause);
  expect((await pictures.next()).done).toBe(true);
});
