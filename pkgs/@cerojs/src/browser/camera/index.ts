/**
 * Show the camera in a `<video>`, and turn its torch on.
 *
 * Showing a camera is easy, and keeping it alive is not. The user locks the phone, answers a message and comes
 * back to a black picture, above all on iPhones. This one comes back by itself. It keeps the camera meanwhile,
 * since Safari forgets the permission about a minute after a page lets it go.
 *
 * The browser asks the user the first time. It works only over HTTPS or on localhost. To read codes from the
 * picture, give `frames` to a reader of `cerojs/qr` or `cerojs/barcode`.
 * @module
 */

import * as Ref from "../../state/ref/index.ts";
import { isError } from "../../_internal/errors.ts";
import { Result, type AsyncResult } from "../../result.ts";
import { TaggedError } from "../../tagged-error.ts";
import { query } from "../permissions/index.ts";

/**
 * The user said no, or the page is not allowed to ask. Safari asks again only if `start` is called from a
 * tap, so give them a button to retry.
 */
export class CameraDenied
  extends /* @__PURE__ */ TaggedError("CameraDenied")<{ cause: unknown; message: string }> {}

/** The device has no camera. */
export class CameraNotFound
  extends /* @__PURE__ */ TaggedError("CameraNotFound")<{ cause: unknown; message: string }> {}

/** There is a camera and it does not work: another app has it, it was unplugged, or the page has no HTTPS. */
export class CameraUnavailable
  extends /* @__PURE__ */ TaggedError("CameraUnavailable")<{ cause: unknown; message: string }> {}

/**
 * The browser refused at once, without asking the user. iPhones do this to an app of the home screen after it
 * opened a link, until it is closed. Trying again does not help: ask them to close the app and open it.
 */
export class CameraBlocked
  extends /* @__PURE__ */ TaggedError("CameraBlocked")<{ cause: unknown; message: string }> {}

/** The camera has no torch, or did not change it. */
export class TorchError
  extends /* @__PURE__ */ TaggedError("TorchError")<{ cause: unknown; message: string }> {}

export type CameraError = CameraDenied | CameraBlocked | CameraNotFound | CameraUnavailable;

/** Which camera, and the size to aim for. */
export interface CameraOptions {
  /** The camera at the back, which is the default, or the one that faces the user. */
  readonly facing?: "environment" | "user";
  /** One of {@link devices}. If it is gone, `facing` decides. */
  readonly deviceId?: string;
  /** The size to aim for. Default: 1280 by 720. */
  readonly width?: number;
  readonly height?: number;
}

/** What the camera is doing. */
export interface CameraState {
  readonly status: "off" | "starting" | "on";
  /** While it is on. */
  readonly stream?: MediaStream;
  /** Whether the torch is lit. It is `undefined` when there is none, as on most computers. */
  readonly torch?: boolean;
  /** Why it is off, if it was not you. */
  readonly error?: CameraError;
}

/** A camera, with its state and its controls. */
export interface Camera {
  readonly state: Ref.ReadonlyRef<CameraState>;
  /**
   * Show the camera in a video. Starting again lets go of the camera and asks for it anew, with the new
   * options. If you stop it meanwhile, it is an `Ok`.
   */
  start(video: HTMLVideoElement, options?: CameraOptions): AsyncResult<void, CameraError>;
  /** Turn it off, and its light with it. */
  stop(): void;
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

/** A person takes longer than this to answer, and Safari to repeat an answer it remembers. */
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

/** The camera can still be busy for a moment, with another app or with the lock screen. */
const WAITS_MS = [300, 1_000];
const PASSING = new Set(["NotReadableError", "AbortError", "InvalidStateError"]);

/** Open it, with patience. `wanted` tells whether someone still waits for it. */
async function openPatiently(
  options: CameraOptions,
  wanted: () => boolean,
): Promise<Result<MediaStream, CameraError>> {
  for (let tries = 0; ;) {
    const opened = await open(options);
    if (opened.ok || !wanted()) return opened;
    if (hidden()) {
      await shown(); // the phone was locked while it opened, which says nothing about the camera
      if (!wanted()) return opened;
      continue;
    }
    const { cause } = opened.error;
    if (tries === WAITS_MS.length || !isError(cause) || !PASSING.has(cause.name)) return opened;
    await sleep(WAITS_MS[tries++]!);
    if (!wanted()) return opened;
  }
}

/** Whether a new picture arrives in time. A frozen camera looks alive in every other way. */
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
 * A camera, off until you start it.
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
 * @example Svelte needs no hook, since `state` is a store. Give it another name, as `$state` is a rune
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
  let turn = 0; // goes up with each start and stop, so that an older one knows it is over
  let session: { readonly video: HTMLVideoElement; readonly options: CameraOptions } | undefined;
  let close = () => {};
  let light = false; // what the user wants of the torch, to put it back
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
    // Without these two, iPhones do not play it, or do it in full screen.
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
    // The system took it: a call, a locked screen, a cable, or a permission taken back. Not when we stop it.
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

  /** The page is back. Try what needs no permission first, and open the camera again only if it is dead. */
  async function resume(): Promise<void> {
    const { status, stream, torch } = state.get();
    if (hidden() || resuming || status !== "on" || !session || !stream) return;
    const { video, options } = session;
    const mine = turn;
    const track = stream.getVideoTracks()[0]!;
    resuming = true;
    try {
      if (track.readyState === "live") {
        // Safari can leave it black while everything says that it works. This is what brings it back.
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
      // Some browsers leave it lit, and only closing the camera turns it off.
      if (!on && (track.getSettings() as { torch?: boolean }).torch === true)
        return (await run(video, options)).mapError(failed);
      state.set({ ...state.get(), torch: on });
      return Result.ok();
    });

  return { state, start, stop: () => end(), setTorch };
}

const shine = (track: MediaStreamTrack, on: boolean): Promise<void> =>
  track.applyConstraints({ advanced: [{ torch: on } as MediaTrackConstraintSet] });

/** The cameras there are, for the user to choose. They have no `label` until the camera was allowed once. */
export const devices = (): AsyncResult<MediaDeviceInfo[], CameraUnavailable> =>
  Result.try(
    async () =>
      (await navigator.mediaDevices.enumerateDevices()).filter(
        (device) => device.kind === "videoinput",
      ),
    unavailable,
  );

export { frames, FramesError, type FramesOptions, type Region } from "./frames.ts";
