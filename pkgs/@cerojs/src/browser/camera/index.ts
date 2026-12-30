/**
 * Show the camera in a `<video>`, and control its torch.
 *
 * A camera picture can turn black after the user locks the phone or switches to another app, mostly on iPhones.
 * `camera` restores the picture when the user returns. It keeps the camera open while the page is hidden, because
 * Safari forgets the permission about a minute after a page releases the camera.
 *
 * The browser asks the user for permission the first time. The camera works only over HTTPS or on localhost. To read
 * codes from the picture, pass each image from `frames` to a reader of `cerojs/qr` or `cerojs/barcode`.
 * @module
 */

import * as Ref from "../../state/ref/index.ts";
import { isError } from "../../_internal/errors.ts";
import { Result, type AsyncResult } from "../../result.ts";
import { TaggedError } from "../../tagged-error.ts";
import { query } from "../permissions/index.ts";

/**
 * The user refused the camera, or the page is not allowed to ask. Safari asks again only if a tap calls `start`, so
 * give the user a button to retry.
 */
export class CameraDenied
  extends /* @__PURE__ */ TaggedError("CameraDenied")<{ cause: unknown; message: string }> {}

/** The browser found no camera, or no camera that meets the request. */
export class CameraNotFound
  extends /* @__PURE__ */ TaggedError("CameraNotFound")<{ cause: unknown; message: string }> {}

/** The camera does not work: another app uses it, someone unplugged it, or the page is not on HTTPS. */
export class CameraUnavailable
  extends /* @__PURE__ */ TaggedError("CameraUnavailable")<{ cause: unknown; message: string }> {}

/**
 * The browser refused immediately, without asking the user. An iPhone does this to a Home Screen web app after the
 * app opened a link. A retry does not help: ask the user to close the app and open it again.
 */
export class CameraBlocked
  extends /* @__PURE__ */ TaggedError("CameraBlocked")<{ cause: unknown; message: string }> {}

/** The camera is off or has no torch, or the torch did not change. */
export class TorchError
  extends /* @__PURE__ */ TaggedError("TorchError")<{ cause: unknown; message: string }> {}

export type CameraError = CameraDenied | CameraBlocked | CameraNotFound | CameraUnavailable;

/** The camera to use, and the preferred picture size. */
export interface CameraOptions {
  /** `"environment"` (default) is the back camera. `"user"` is the camera that faces the user. */
  readonly facing?: "environment" | "user";
  /** The `deviceId` of a camera from {@link devices}. If that camera is gone, `facing` decides. */
  readonly deviceId?: string;
  /** The preferred width in pixels. Default: 1280. */
  readonly width?: number;
  /** The preferred height in pixels. Default: 720. */
  readonly height?: number;
}

/** The current state of the camera. */
export interface CameraState {
  readonly status: "off" | "starting" | "on";
  /** The video stream, present while `status` is `"on"`. */
  readonly stream?: MediaStream;
  /** Whether the torch is lit. `undefined` while the camera is not on, or without a torch, as on most computers. */
  readonly torch?: boolean;
  /** The failure that turned the camera off. Absent after `stop`. */
  readonly error?: CameraError;
}

/** A camera, with its state and controls. */
export interface Camera {
  readonly state: Ref.ReadonlyRef<CameraState>;
  /**
   * Show the camera in a video. A second `start` releases the camera and requests it again with the new options.
   * If you call `stop` or `start` before this call finishes, this call returns `Ok`.
   */
  start(video: HTMLVideoElement, options?: CameraOptions): AsyncResult<void, CameraError>;
  /** Turn the camera and its torch off. */
  stop(): void;
  /**
   * Turn the torch on or off. It fails with `TorchError` while the camera is off, when the camera has no torch, or
   * when the torch does not change.
   */
  setTorch(on: boolean): AsyncResult<void, TorchError>;
}

const messageOf = (cause: unknown): string => (isError(cause) ? cause.message : String(cause));

const unavailable = (cause: unknown): CameraUnavailable =>
  CameraUnavailable.make({ cause, message: `The camera does not work: ${messageOf(cause)}` });

function failure(cause: unknown): CameraError {
  const name = isError(cause) ? cause.name : "";
  if (name === "NotAllowedError" || name === "SecurityError")
    return CameraDenied.make({ cause, message: "The camera is not allowed" });
  if (name === "NotFoundError" || name === "OverconstrainedError")
    return CameraNotFound.make({ cause, message: "There is no such camera" });
  return unavailable(cause);
}

const hidden = (): boolean => typeof document !== "undefined" && document.hidden;

const shown = (): Promise<void> =>
  new Promise((resolve) => {
    const look = () => {
      if (hidden()) return;
      document.removeEventListener("visibilitychange", look);
      resolve();
    };
    document.addEventListener("visibilitychange", look);
    look();
  });

const sleep = (ms: number): Promise<void> => new Promise((resolve) => setTimeout(resolve, ms));

/** A refusal faster than this did not come from a person or from a permission that Safari remembers. */
const TOO_FAST_TO_ASK_MS = 100;

async function request(video: MediaTrackConstraints): Promise<Result<MediaStream, CameraError>> {
  const start = performance.now();
  const opened = await Result.try(
    async () => navigator.mediaDevices.getUserMedia({ video, audio: false }),
    failure,
  );
  if (
    opened.ok ||
    opened.error._tag !== "CameraDenied" ||
    performance.now() - start > TOO_FAST_TO_ASK_MS
  )
    return opened;
  const permission = await query("camera");
  if (!permission.ok || permission.value !== "prompt") return opened;
  return CameraBlocked.fail({
    cause: opened.error.cause,
    message: "The browser did not ask for the camera. Close the app and open it again",
  });
}

async function open({
  facing = "environment",
  deviceId,
  width = 1280,
  height = 720,
}: CameraOptions): Promise<Result<MediaStream, CameraError>> {
  const size = { width: { ideal: width }, height: { ideal: height } };
  if (deviceId) {
    const chosen = await request({ ...size, deviceId: { exact: deviceId } });
    if (chosen.ok || chosen.error._tag !== "CameraNotFound") return chosen;
  }
  return request({ ...size, facingMode: { ideal: facing } });
}

/** Delays between retries, because another app or the lock screen can keep the camera busy for a moment. */
const WAITS_MS = [300, 1_000];
const PASSING = new Set(["NotReadableError", "AbortError", "InvalidStateError"]);

/** Open the camera, with retries. `wanted` tells whether a caller still waits for the camera. */
async function openPatiently(
  options: CameraOptions,
  wanted: () => boolean,
): Promise<Result<MediaStream, CameraError>> {
  for (let tries = 0; ;) {
    const opened = await open(options);
    if (opened.ok || !wanted()) return opened;
    if (hidden()) {
      await shown(); // the phone locked during the request, so the failure says nothing about the camera
      if (!wanted()) return opened;
      continue;
    }
    const { cause } = opened.error;
    if (tries === WAITS_MS.length || !isError(cause) || !PASSING.has(cause.name)) return opened;
    await sleep(WAITS_MS[tries++]!);
    if (!wanted()) return opened;
  }
}

/** Whether a new picture arrives in time. A frozen camera shows no other sign of the freeze. */
const showsPicture = (
  video: HTMLVideoElement,
  track: MediaStreamTrack,
  ms: number,
): Promise<boolean> =>
  new Promise((resolve) => {
    const done = (arrived: boolean) => {
      clearTimeout(timer);
      track.removeEventListener("unmute", look);
      video.removeEventListener("timeupdate", arrive);
      resolve(arrived);
    };
    const arrive = () => done(true);
    const look = () => {
      if (track.muted) return track.addEventListener("unmute", look, { once: true });
      if (typeof video.requestVideoFrameCallback === "function")
        video.requestVideoFrameCallback(arrive);
      else video.addEventListener("timeupdate", arrive);
    };
    const timer = setTimeout(() => done(false), ms);
    look();
  });

// `torch` is not in the types of the DOM.
function hasTorch(track: MediaStreamTrack): boolean {
  const capabilities = (track.getCapabilities?.() ?? {}) as { torch?: unknown };
  return Boolean(capabilities.torch) || "torch" in track.getSettings();
}

/**
 * Make a camera object. The camera is off until you call `start`.
 *
 * @example
 * ```ts
 * import { camera } from "cerojs/browser/camera";
 *
 * const back = camera();
 * (await back.start(video)).match({
 *   Ok: () => {},
 *   CameraDenied: () => show("Allow the camera and try again"),
 *   CameraBlocked: () => show("Close the app and open it again"),
 *   CameraNotFound: () => show("There is no camera"),
 *   CameraUnavailable: () => show("Close the other app that uses the camera"),
 * });
 *
 * if (back.state.get().torch !== undefined) await back.setTorch(true);
 * back.stop();
 * ```
 *
 * @example Svelte needs no hook, because `state` is a store. Rename `state`, because `$state` is a rune
 * ```svelte
 * <script lang="ts">
 *   import { onMount } from "svelte";
 *   import { camera } from "cerojs/browser/camera";
 *
 *   const back = camera();
 *   const now = back.state;
 *   let video: HTMLVideoElement;
 *
 *   onMount(() => back.stop); // turns it off with the component
 * </script>
 *
 * <video bind:this={video} muted></video>
 * {#if $now.status === "off"}
 *   <button onclick={() => back.start(video)}>Scan</button>
 * {/if}
 * {#if $now.torch !== undefined}
 *   <button onclick={() => back.setTorch(!$now.torch)}>Torch</button>
 * {/if}
 * {#if $now.error}
 *   <p>{$now.error.message}</p>
 * {/if}
 * ```
 */
export function camera(): Camera {
  const state = Ref.make<CameraState>({ status: "off" });
  let turn = 0; // increases with each start and stop, so an older call knows that it is outdated
  let session: { readonly video: HTMLVideoElement; readonly options: CameraOptions } | undefined;
  let close = () => {};
  let light = false; // the torch setting of the user, to restore it
  let resuming = false;

  function end(error?: CameraError): void {
    turn++;
    session = undefined;
    close();
    close = () => {};
    if (typeof document !== "undefined") {
      document.removeEventListener("visibilitychange", resume);
      window.removeEventListener("pageshow", resume);
    }
    state.set(error ? { status: "off", error } : { status: "off" });
  }

  const start = (
    video: HTMLVideoElement,
    options: CameraOptions = {},
  ): AsyncResult<void, CameraError> => {
    session = { video, options };
    light = false;
    if (typeof document !== "undefined") {
      document.addEventListener("visibilitychange", resume);
      window.addEventListener("pageshow", resume);
    }
    return Result.fromAsync(run(video, options));
  };

  async function run(
    video: HTMLVideoElement,
    options: CameraOptions,
  ): Promise<Result<void, CameraError>> {
    const mine = ++turn;
    const current = () => mine === turn;
    close();
    close = () => {};
    state.set({ status: "starting" });

    const opened = await openPatiently(options, current);
    const stopTracks = () => {
      if (opened.ok) for (const track of opened.value.getTracks()) track.stop();
    };
    if (!current()) {
      stopTracks();
      return Result.ok();
    }
    if (!opened.ok) {
      end(opened.error);
      return opened;
    }
    const stream = opened.value;
    close = () => {
      stopTracks();
      // Safari 27 paints a second stream too small if the first is still there.
      if (video.srcObject === stream) video.srcObject = null;
    };
    // Without `muted` and `playsInline`, iPhones do not play the video, or play it in full screen.
    video.muted = true;
    video.playsInline = true;
    video.srcObject = stream;
    const played = await Result.try(async () => video.play(), unavailable);
    if (!current()) return Result.ok();
    if (!played.ok && !hidden()) {
      end(played.error);
      return played;
    }

    const track = stream.getVideoTracks()[0]!;
    const since = performance.now();
    // The system ended the track: a call, a locked screen, a cable or a revoked permission. Our own stop does not.
    track.addEventListener("ended", () => {
      if (!current() || hidden()) return; // `resume` sees it when the page is back
      if (performance.now() - since < 2_000) end(unavailable("it stops as soon as it starts"));
      else void run(video, options);
    });
    const torch = hasTorch(track);
    if (torch && light) light = (await Result.try(async () => shine(track, true), unavailable)).ok;
    if (!current()) return Result.ok();
    state.set({ status: "on", stream, ...(torch && { torch: light }) });
    return Result.ok();
  }

  /** The page is visible again. First restart playback, which needs no permission. Reopen only a dead camera. */
  async function resume(): Promise<void> {
    const { status, stream, torch } = state.get();
    if (hidden() || resuming || status !== "on" || !session || !stream) return;
    const { video, options } = session;
    const mine = turn;
    const track = stream.getVideoTracks()[0]!;
    resuming = true;
    try {
      if (track.readyState === "live") {
        // Safari can leave the video black while the track looks fine. Reassigning `srcObject` restores the picture.
        video.srcObject = null;
        video.srcObject = stream;
        void Result.try(async () => video.play(), unavailable);
        if (await showsPicture(video, track, 1_500)) {
          // Locking the phone puts the torch out.
          if (
            mine === turn &&
            torch &&
            !(await Result.try(async () => shine(track, true), unavailable)).ok &&
            mine === turn
          ) {
            light = false;
            state.set({ ...state.get(), torch: false });
          }
          return;
        }
      }
    } finally {
      resuming = false;
    }
    if (mine === turn && !hidden()) await run(video, options);
  }

  const setTorch = (on: boolean): AsyncResult<void, TorchError> =>
    Result.fromAsync(async (): Promise<Result<void, TorchError>> => {
      const { stream, torch } = state.get();
      if (!session || !stream || torch === undefined) {
        return TorchError.fail({
          cause: undefined,
          message: stream ? "This camera has no torch" : "The camera is off",
        });
      }
      const { video, options } = session;
      const mine = turn;
      const failed = (cause: unknown) =>
        TorchError.make({ cause, message: `The torch did not change: ${messageOf(cause)}` });
      const track = stream.getVideoTracks()[0]!;
      const changed = await Result.try(async () => shine(track, on), failed);
      if (mine !== turn) return Result.ok();
      if (!changed.ok) return changed;
      light = on;
      // Some browsers leave the torch lit, and only a camera restart turns the torch off.
      if (!on && (track.getSettings() as { torch?: boolean }).torch === true)
        return (await run(video, options)).mapError(failed);
      state.set({ ...state.get(), torch: on });
      return Result.ok();
    });

  return { state, start, stop: () => end(), setTorch };
}

const shine = (track: MediaStreamTrack, on: boolean): Promise<void> =>
  track.applyConstraints({ advanced: [{ torch: on } as MediaTrackConstraintSet] });

/**
 * List the cameras, so the user can choose one. The cameras have no `label` until the user allows camera access
 * once. A page without HTTPS, or a browser that refuses, gives a `CameraUnavailable`.
 */
export const devices = (): AsyncResult<MediaDeviceInfo[], CameraUnavailable> =>
  Result.try(
    async () =>
      (await navigator.mediaDevices.enumerateDevices()).filter(
        (device) => device.kind === "videoinput",
      ),
    unavailable,
  );

export { frames, FramesError, type FramesOptions, type Region } from "./frames.ts";
