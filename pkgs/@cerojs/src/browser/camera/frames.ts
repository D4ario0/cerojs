import { Result } from "../../result.ts";
import { TaggedError } from "../../tagged-error.ts";

/**
 * The options make no sense, there is no canvas, or the browser does not give the pixels, as those of a video of
 * another site.
 */
export class FramesError
  extends /* @__PURE__ */ TaggedError("FramesError")<{
    message: string;
    cause?: unknown;
  }> {}

/** A part of the picture, in fractions of its size: `{ x: 0, y: 0.4, width: 1, height: 0.2 }` is a strip across it. */
export interface Region {
  readonly x: number;
  readonly y: number;
  readonly width: number;
  readonly height: number;
}

export interface FramesOptions {
  /** Ends the loop, also while it waits for a picture. */
  readonly signal?: AbortSignal;
  /** At most this many each second. Default: every picture of the video. */
  readonly perSecond?: number;
  /** What to take of the picture: `"center"` is a square of two thirds of its shorter side. Default: all of it. */
  readonly region?: "center" | Region;
  /** Make it smaller, if it is larger, so that its longer side has this many pixels. */
  readonly maxSide?: number;
}

function check(ok: boolean, expected: string): void {
  if (!ok) throw FramesError.make({ message: `frames: expected ${expected}` });
}

function cut(
  width: number,
  height: number,
  region: FramesOptions["region"],
): [x: number, y: number, width: number, height: number] {
  if (region === "center") {
    const side = Math.round((Math.min(width, height) * 2) / 3);
    return [Math.round((width - side) / 2), Math.round((height - side) / 2), side, side];
  }
  const { x, y, width: w, height: h } = region ?? { x: 0, y: 0, width: 1, height: 1 };
  const [left, top] = [Math.floor(x * width), Math.floor(y * height)];
  return [
    left,
    top,
    Math.max(1, Math.min(width - left, Math.round(w * width))),
    Math.max(1, Math.min(height - top, Math.round(h * height))),
  ];
}

/** Wait for the next picture. Browsers give none while the page is hidden. `false` if the signal ended it. */
const nextPicture = (video: HTMLVideoElement, signal: AbortSignal | undefined): Promise<boolean> =>
  new Promise((resolve) => {
    if (signal?.aborted) return resolve(false);
    const byVideo = typeof video.requestVideoFrameCallback === "function";
    const arrived = () => {
      signal?.removeEventListener("abort", ended);
      resolve(true);
    };
    const ended = () => {
      if (byVideo) video.cancelVideoFrameCallback(id);
      else cancelAnimationFrame(id);
      resolve(false);
    };
    signal?.addEventListener("abort", ended, { once: true });
    const id = byVideo ? video.requestVideoFrameCallback(arrived) : requestAnimationFrame(arrived);
  });

/**
 * The pixels of a video while it plays, one picture after another. It takes the next one when you ask for it,
 * so slow work skips pictures instead of piling them up. It waits while the video is stopped or the page is
 * hidden, and `signal` ends it.
 *
 * Each picture is a `Result`, as when you read a `Stream` with `for await`. A failure is the last one.
 *
 * @example
 * ```ts
 * const reader = yield* qrReader(); // from cerojs/qr
 * for await (const image of frames(video, { signal, perSecond: 8, region: "center", maxSide: 400 })) {
 *   const code = image.flatMap(image => reader.read(image));
 *   if (code.ok) onScan(code.value);
 * }
 * ```
 */
export async function* frames(
  video: HTMLVideoElement,
  options: FramesOptions = {},
): AsyncGenerator<Result<ImageData, FramesError>, void, undefined> {
  try {
    for await (const image of pictures(video, options)) yield Result.ok(image);
  } catch (cause) {
    const message = cause instanceof Error ? cause.message : String(cause);
    yield Result.error(
      FramesError.is(cause) ? cause : FramesError.make({ message: `frames: ${message}`, cause }),
    );
  }
}

async function* pictures(
  video: HTMLVideoElement,
  options: FramesOptions,
): AsyncGenerator<ImageData, void, undefined> {
  const { signal, perSecond = Infinity, region, maxSide = Infinity } = options;
  check(perSecond > 0, `a perSecond of more than 0, got ${perSecond}`);
  check(maxSide >= 1, `a maxSide of 1 or more, got ${maxSide}`);
  if (region && region !== "center") {
    const { x, y, width, height } = region;
    check(
      x >= 0 &&
        y >= 0 &&
        width > 0 &&
        height > 0 &&
        x + width <= 1.000001 &&
        y + height <= 1.000001,
      "a region inside the picture, in fractions from 0 to 1",
    );
  }
  const canvas = document.createElement("canvas");
  const context = canvas.getContext("2d", { willReadFrequently: true });
  if (!context) throw FramesError.make({ message: "frames: this browser gave no canvas" });

  let last = -Infinity;
  while (await nextPicture(video, signal)) {
    const now = performance.now();
    // Pictures come a little early or late: half of one of 60 per second.
    if (now - last < 1000 / perSecond - 8 || video.videoWidth === 0) continue;
    last = now;
    const [x, y, width, height] = cut(video.videoWidth, video.videoHeight, region);
    const scale = Math.min(1, maxSide / Math.max(width, height));
    const [w, h] = [
      Math.max(1, Math.round(width * scale)),
      Math.max(1, Math.round(height * scale)),
    ];
    // A new size also clears the canvas, and a phone that is turned changes it.
    if (canvas.width !== w) canvas.width = w;
    if (canvas.height !== h) canvas.height = h;
    // The edges of a code stay sharp.
    context.imageSmoothingEnabled = false;
    context.drawImage(video, x, y, width, height, 0, 0, w, h);
    yield context.getImageData(0, 0, w, h);
  }
}
