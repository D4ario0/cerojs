import { afterEach, describe, expect, expectTypeOf, it, vi } from "vite-plus/test";
import type { AsyncResult } from "cerojs";
import { camera, devices, type CameraError, type CameraState } from "cerojs/browser/camera";
import { locate, watch as watchLocation } from "cerojs/browser/geolocation";
import { query, watch as watchPermission } from "cerojs/browser/permissions";
import type { Ref } from "cerojs/state";
import { expectError, expectOk } from "cerojs/testing";

afterEach(() => vi.unstubAllGlobals());

const settle = () => new Promise<void>((resolve) => setTimeout(resolve, 0));
const refuse = (name: string) => new DOMException(name, name);
function follow<A>(ref: Ref.ReadonlyRef<A>) {
  const seen: A[] = [];
  return { seen, stop: ref.subscribe((value) => seen.push(value)) };
}

describe("permissions", () => {
  function browser(state: PermissionState) {
    const status = Object.assign(new EventTarget(), { state });
    const add = vi.spyOn(status, "addEventListener");
    const remove = vi.spyOn(status, "removeEventListener");
    const ask = vi.fn(async (_: { name: string }) => status);
    vi.stubGlobal("navigator", { permissions: { query: ask } });
    return {
      ask,
      add,
      remove,
      change(next: PermissionState) {
        status.state = next;
        status.dispatchEvent(new Event("change"));
      },
    };
  }

  it("query gives the state, or says that the browser does not know", async () => {
    const { ask } = browser("prompt");
    expect(await expectOk(query("camera"))).toBe("prompt");
    expect(ask).toHaveBeenCalledWith({ name: "camera" });
    vi.stubGlobal("navigator", {
      permissions: { query: () => Promise.reject(new TypeError("no such name")) },
    });
    await expectError(query("clipboard-read"), "PermissionsError");
    vi.stubGlobal("navigator", {});
    await expectError(query("camera"), "PermissionsError");
  });

  it("watch follows the settings only while someone listens", async () => {
    const { ask, add, remove, change } = browser("prompt");
    const camera = watchPermission("camera");
    expect(ask).not.toHaveBeenCalled();
    const [one, two] = [follow(camera), follow(camera.map((state) => state === "granted"))];
    await settle();
    change("granted");
    expect(one.seen).toEqual([undefined, "prompt", "granted"]);
    expect(two.seen).toEqual([false, true]);
    expect(ask).toHaveBeenCalledOnce();
    one.stop();
    one.stop();
    expect(remove).not.toHaveBeenCalled();
    two.stop();
    expect(remove).toHaveBeenCalledOnce();
    follow(camera);
    await settle();
    expect(add).toHaveBeenCalledTimes(2);
  });

  it("watch stays undefined when the browser does not know, and ignores an answer that comes late", async () => {
    vi.stubGlobal("navigator", {});
    const unknown = follow(watchPermission("camera"));
    await settle();
    expect(unknown.seen).toEqual([undefined]);
    const { add } = browser("granted");
    const late = follow(watchPermission("camera"));
    late.stop();
    await settle();
    expect(late.seen).toEqual([undefined]);
    expect(add).not.toHaveBeenCalled();
  });
});

describe("geolocation", () => {
  const here = (latitude: number) => ({ coords: { latitude } }) as GeolocationPosition;
  const problem = (code: number) => ({ code, message: `code ${code}` }) as GeolocationPositionError;

  it("locate gives the position, with a timeout by default", async () => {
    const get = vi.fn((ok: PositionCallback, _fail?: unknown, _options?: PositionOptions) =>
      ok(here(1)),
    );
    vi.stubGlobal("navigator", { geolocation: { getCurrentPosition: get } });
    expect((await expectOk(locate({ enableHighAccuracy: true }))).coords.latitude).toBe(1);
    expect(get.mock.calls[0]![2]).toEqual({ timeout: 10_000, enableHighAccuracy: true });
    await locate({ timeout: 5 });
    expect(get.mock.calls[1]![2]).toEqual({ timeout: 5 });
  });

  it("locate tells the failures apart", async () => {
    for (const [code, tag] of [
      [1, "LocationDenied"],
      [2, "LocationUnavailable"],
      [3, "LocationTimeout"],
    ] as const) {
      vi.stubGlobal("navigator", {
        geolocation: {
          getCurrentPosition: (_: unknown, fail: PositionErrorCallback) => fail(problem(code)),
        },
      });
      expect((await expectError(locate(), tag)).message).toBe(`code ${code}`);
    }
    vi.stubGlobal("navigator", {});
    await expectError(locate(), "LocationUnavailable");
  });

  it("watch keeps the last position through a failure, and frees the sensor", async () => {
    let ok!: PositionCallback, fail!: PositionErrorCallback;
    const clearWatch = vi.fn();
    const watchPosition = vi.fn((a: PositionCallback, b: PositionErrorCallback) => {
      ok = a;
      fail = b;
      return 0;
    });
    vi.stubGlobal("navigator", { geolocation: { watchPosition, clearWatch } });
    const tracked = watchLocation();
    const { seen, stop } = follow(tracked);
    await settle();
    ok(here(1));
    fail(problem(3));
    ok(here(2));
    expect(seen).toEqual([
      {},
      { position: here(1) },
      { position: here(1), error: expect.objectContaining({ _tag: "LocationTimeout" }) },
      { position: here(2) },
    ]);
    expect(clearWatch).not.toHaveBeenCalled();
    stop();
    expect(clearWatch).toHaveBeenCalledExactlyOnceWith(0);

    follow(tracked).stop(); // before it began
    await settle();
    expect(watchPosition).toHaveBeenCalledOnce();
  });

  it("watch says when there is none", async () => {
    vi.stubGlobal("navigator", {});
    const { seen } = follow(watchLocation());
    await settle();
    expect(seen.at(-1)).toMatchObject({ error: { _tag: "LocationUnavailable" } });
  });
});

describe("camera", () => {
  /** A phone. Its torch works, does not turn off, or is not there. */
  function phone({ torch = "works" as "works" | "stuck" | "none" } = {}) {
    const streams: { stream: MediaStream; track: any }[] = [];
    const getUserMedia = vi.fn(async (_: MediaStreamConstraints) => {
      let lit = false;
      const track = Object.assign(new EventTarget(), {
        stop: vi.fn(),
        getCapabilities: () => (torch === "none" ? {} : { torch: true }),
        getSettings: () => (torch === "none" ? {} : { torch: lit }),
        applyConstraints: vi.fn(async ({ advanced: [set] }: any) => {
          if (set.torch || torch === "works") lit = set.torch;
        }),
      });
      const stream = {
        getTracks: () => [track],
        getVideoTracks: () => [track],
      } as unknown as MediaStream;
      streams.push({ stream, track });
      return stream;
    });
    vi.stubGlobal("navigator", { mediaDevices: { getUserMedia } });
    const video = { play: vi.fn(async () => {}), srcObject: null } as unknown as HTMLVideoElement;
    return { streams, getUserMedia, video };
  }
  const states = (seen: CameraState[]) =>
    seen.map(({ status, torch, error }) => [status, torch, error?._tag]);

  it("shows the camera at the back, and stops it", async () => {
    const { streams, getUserMedia, video } = phone({ torch: "none" });
    const own = camera();
    const { seen } = follow(own.state);
    await expectOk(own.start(video));
    expect(getUserMedia).toHaveBeenCalledExactlyOnceWith({
      audio: false,
      video: {
        width: { ideal: 1280 },
        height: { ideal: 720 },
        facingMode: { ideal: "environment" },
      },
    });
    expect(video).toMatchObject({ srcObject: streams[0]!.stream, muted: true, playsInline: true });
    expect(own.state.get().stream).toBe(streams[0]!.stream);
    own.stop();
    expect(streams[0]!.track.stop).toHaveBeenCalledOnce();
    expect(video.srcObject).toBeNull();
    expect(states(seen)).toEqual([
      ["off", undefined, undefined],
      ["starting", undefined, undefined],
      ["on", undefined, undefined],
      ["off", undefined, undefined],
    ]);
    expectTypeOf(own.start).returns.toEqualTypeOf<AsyncResult<void, CameraError>>();
  });

  it("tells the failures apart", async () => {
    const { video } = phone();
    for (const [name, tag] of [
      ["NotAllowedError", "CameraDenied"],
      ["SecurityError", "CameraDenied"],
      ["NotFoundError", "CameraNotFound"],
      ["NotReadableError", "CameraUnavailable"],
    ] as const) {
      vi.stubGlobal("navigator", {
        mediaDevices: { getUserMedia: () => Promise.reject(refuse(name)) },
      });
      const own = camera();
      const error = await expectError(own.start(video), tag);
      expect(own.state.get()).toEqual({ status: "off", error });
    }
    vi.stubGlobal("navigator", {}); // without HTTPS
    await expectError(camera().start(video), "CameraUnavailable");
    await expectError(devices(), "CameraUnavailable");
  });

  it("uses any camera when the chosen one is gone, but not when it is refused", async () => {
    const { getUserMedia, video } = phone();
    getUserMedia.mockRejectedValueOnce(refuse("OverconstrainedError"));
    await expectOk(camera().start(video, { deviceId: "old", facing: "user" }));
    expect(getUserMedia.mock.calls.map(([{ video }]) => video)).toEqual([
      expect.objectContaining({ deviceId: { exact: "old" } }),
      expect.objectContaining({ facingMode: { ideal: "user" } }),
    ]);
    getUserMedia.mockClear();
    getUserMedia.mockRejectedValueOnce(refuse("NotAllowedError"));
    await expectError(camera().start(video, { deviceId: "old" }), "CameraDenied");
    expect(getUserMedia).toHaveBeenCalledOnce();
  });

  it("leaves nothing on when it is stopped or started again while it opens", async () => {
    const { streams, video } = phone();
    const own = camera();
    const first = own.start(video);
    own.stop();
    await expectOk(first);
    expect(streams[0]!.track.stop).toHaveBeenCalledOnce();
    expect(own.state.get()).toEqual({ status: "off" });

    const [second, third] = [own.start(video), own.start(video, { facing: "user" })];
    await expectOk(second);
    await expectOk(third);
    expect(streams.map(({ track }) => track.stop.mock.calls.length)).toEqual([1, 1, 0]);
    expect(video.srcObject).toBe(streams[2]!.stream);
    await expectOk(own.start(video));
    expect(streams.map(({ track }) => track.stop.mock.calls.length)).toEqual([1, 1, 1, 0]);
  });

  it("turns off when the video does not play, or the camera is unplugged", async () => {
    const { streams, video } = phone();
    const own = camera();
    (video.play as any).mockRejectedValueOnce(refuse("NotSupportedError"));
    await expectError(own.start(video), "CameraUnavailable");
    expect(streams[0]!.track.stop).toHaveBeenCalledOnce();

    await expectOk(own.start(video));
    streams[0]!.track.dispatchEvent(new Event("ended")); // an old one
    expect(own.state.get().status).toBe("on");
    streams[1]!.track.dispatchEvent(new Event("ended"));
    expect(own.state.get()).toMatchObject({ status: "off", error: { _tag: "CameraUnavailable" } });
    expect(video.srcObject).toBeNull();
  });

  it("lights the torch, and puts it out", async () => {
    const { video } = phone();
    const own = camera();
    await expectError(own.setTorch(true), "TorchError");
    await expectOk(own.start(video));
    const { seen } = follow(own.state.map((state) => state.torch));
    await expectOk(own.setTorch(true));
    await expectOk(own.setTorch(false));
    expect(seen).toEqual([false, true, false]);
  });

  it("opens the camera again when that is the only way to put the torch out", async () => {
    const { streams, getUserMedia, video } = phone({ torch: "stuck" });
    const own = camera();
    await expectOk(own.start(video, { facing: "user" }));
    await expectOk(own.setTorch(true));
    await expectOk(own.setTorch(false));
    expect(streams).toHaveLength(2);
    expect(streams[0]!.track.stop).toHaveBeenCalledOnce();
    expect(getUserMedia.mock.calls[1]).toEqual(getUserMedia.mock.calls[0]);
    expect(own.state.get()).toMatchObject({ status: "on", torch: false });
  });

  it("says when there is no torch, or it does not change", async () => {
    const none = phone({ torch: "none" });
    const own = camera();
    await expectOk(own.start(none.video));
    expect(own.state.get()).not.toHaveProperty("torch");
    await expectError(own.setTorch(true), "TorchError");

    const { streams, video } = phone();
    const other = camera();
    await expectOk(other.start(video));
    streams[0]!.track.applyConstraints.mockRejectedValueOnce(refuse("OverconstrainedError"));
    await expectError(other.setTorch(true), "TorchError");
    expect(other.state.get().torch).toBe(false);
  });

  it("devices lists only cameras", async () => {
    vi.stubGlobal("navigator", {
      mediaDevices: {
        enumerateDevices: async () => [
          { kind: "audioinput" },
          { kind: "videoinput", label: "Back" },
        ],
      },
    });
    expect(await expectOk(devices())).toEqual([{ kind: "videoinput", label: "Back" }]);
  });
});
