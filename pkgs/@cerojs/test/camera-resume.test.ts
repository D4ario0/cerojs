import { afterEach, beforeEach, describe, expect, it, vi } from "vite-plus/test";
import { camera } from "cerojs/browser/camera";
import { expectError, expectOk } from "cerojs/testing";

/** A phone whose screen can be locked, and whose camera can misbehave. */
function phone() {
  vi.useFakeTimers();
  const page = Object.assign(new EventTarget(), { hidden: false });
  const pane = new EventTarget();
  vi.stubGlobal("document", page);
  vi.stubGlobal("window", pane);
  const tracks: any[] = [];
  const failures: (string | undefined)[] = [];
  let pictures = true;
  let permission = "granted";

  const getUserMedia = vi.fn(async () => {
    const name = failures.shift();
    if (name) throw new DOMException(name, name);
    let lit = false;
    const track = Object.assign(new EventTarget(), {
      readyState: "live",
      muted: false,
      stop: vi.fn(() => {
        track.readyState = "ended";
      }),
      getCapabilities: () => ({ torch: true }),
      getSettings: () => ({ torch: lit }),
      applyConstraints: vi.fn(async ({ advanced: [set] }: any) => {
        lit = set.torch;
      }),
      putOut: () => {
        lit = false;
      },
      lit: () => lit,
    });
    tracks.push(track);
    return { getTracks: () => [track], getVideoTracks: () => [track] };
  });
  vi.stubGlobal("navigator", {
    mediaDevices: { getUserMedia },
    permissions: { query: async () => ({ state: permission }) },
  });

  const attached: unknown[] = [];
  let source: unknown = null;
  const video = Object.assign(new EventTarget(), {
    play: vi.fn(async () => {}),
    requestVideoFrameCallback: (run: () => void) => {
      if (pictures && tracks.at(-1).readyState === "live") setTimeout(run, 16);
    },
  }) as unknown as HTMLVideoElement;
  Object.defineProperty(video, "srcObject", {
    get: () => source,
    set: (value) => {
      attached.push(value && "stream");
      source = value;
    },
  });

  return {
    video,
    tracks,
    attached,
    getUserMedia,
    failures,
    page,
    allow: (state: string) => {
      permission = state;
    },
    freeze: () => {
      pictures = false;
    },
    thaw: () => {
      pictures = true;
    },
    lock() {
      page.hidden = true;
      page.dispatchEvent(new Event("visibilitychange"));
    },
    async unlock(ms = 5_000) {
      page.hidden = false;
      page.dispatchEvent(new Event("visibilitychange"));
      await vi.advanceTimersByTimeAsync(ms);
    },
    /** The system takes the camera. */
    take(track = tracks.at(-1)) {
      track.readyState = "ended";
      track.dispatchEvent(new Event("ended"));
    },
  };
}

let device: ReturnType<typeof phone>;
beforeEach(() => {
  device = phone();
});
afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllGlobals();
});

describe("when the phone is locked and unlocked", () => {
  it("shows the same camera again, without asking for it", async () => {
    const own = camera();
    await expectOk(own.start(device.video));
    device.attached.length = 0;
    device.lock();
    expect(device.tracks[0].stop).not.toHaveBeenCalled(); // Safari would forget the permission
    await device.unlock();
    expect(device.attached).toEqual([null, "stream"]);
    expect(device.video.play).toHaveBeenCalledTimes(2);
    expect(device.getUserMedia).toHaveBeenCalledOnce();
    expect(own.state.get().status).toBe("on");
  });

  it("waits for a muted camera to come back", async () => {
    const own = camera();
    await expectOk(own.start(device.video));
    device.lock();
    device.tracks[0].muted = true;
    await device.unlock(1_000);
    device.tracks[0].muted = false;
    device.tracks[0].dispatchEvent(new Event("unmute"));
    await vi.advanceTimersByTimeAsync(5_000);
    expect(device.getUserMedia).toHaveBeenCalledOnce();
    expect(own.state.get().status).toBe("on");
  });

  it("opens the camera again when no picture arrives", async () => {
    for (const problem of ["frozen", "muted", "ended"]) {
      vi.useRealTimers();
      device = phone();
      const own = camera();
      await expectOk(own.start(device.video, { facing: "user" }));
      device.lock();
      if (problem === "frozen") device.freeze();
      if (problem === "muted") device.tracks[0].muted = true;
      if (problem === "ended") device.take();
      expect(own.state.get().status).toBe("on"); // it does not give up while nobody looks
      await device.unlock(1_600);
      device.thaw();
      await vi.advanceTimersByTimeAsync(3_000);
      expect(device.getUserMedia, problem).toHaveBeenCalledTimes(2);
      expect((device.getUserMedia.mock.calls as unknown[][])[1]).toEqual(
        (device.getUserMedia.mock.calls as unknown[][])[0],
      );
      expect(device.tracks[0].readyState).toBe("ended");
      expect(own.state.get().status).toBe("on");
      own.stop();
    }
  });

  it("is patient with a camera that is still busy", async () => {
    const own = camera();
    await expectOk(own.start(device.video));
    device.lock();
    device.take();
    device.failures.push("NotReadableError", "AbortError");
    await device.unlock();
    expect(device.getUserMedia).toHaveBeenCalledTimes(4);
    expect(own.state.get().status).toBe("on");
  });

  it("starts when the phone is unlocked, if it was locked while it opened", async () => {
    const own = camera();
    device.failures.push("NotAllowedError");
    device.lock();
    const starting = own.start(device.video);
    await vi.advanceTimersByTimeAsync(10_000);
    expect(own.state.get().status).toBe("starting");
    await device.unlock();
    await expectOk(starting);
    expect(own.state.get().status).toBe("on");
  });

  it("lights the torch again, which locking puts out", async () => {
    const own = camera();
    await expectOk(own.start(device.video));
    await expectOk(own.setTorch(true));
    device.lock();
    device.tracks[0].putOut();
    await device.unlock();
    expect(device.tracks[0].lit()).toBe(true);
    device.lock();
    device.take();
    await device.unlock();
    expect(device.tracks[1].lit()).toBe(true);
    expect(own.state.get().torch).toBe(true);
  });

  it("stays off after stop, also if that is while it was locked", async () => {
    const own = camera();
    await expectOk(own.start(device.video));
    device.lock();
    own.stop();
    await device.unlock();
    expect(device.getUserMedia).toHaveBeenCalledOnce();
    expect(own.state.get()).toEqual({ status: "off" });
  });

  it("says so when the permission is gone, and starts again from a tap", async () => {
    const own = camera();
    await expectOk(own.start(device.video));
    device.lock();
    device.take();
    device.allow("denied");
    device.failures.push("NotAllowedError");
    await device.unlock();
    expect(own.state.get()).toMatchObject({ status: "off", error: { _tag: "CameraDenied" } });
    await expectOk(own.start(device.video));
    expect(own.state.get().status).toBe("on");
  });
});

describe("while the page is seen", () => {
  it("opens the camera again when the system takes it, but not forever", async () => {
    const own = camera();
    await expectOk(own.start(device.video));
    await vi.advanceTimersByTimeAsync(10_000);
    device.take();
    await vi.advanceTimersByTimeAsync(100);
    expect(device.getUserMedia).toHaveBeenCalledTimes(2);
    expect(own.state.get().status).toBe("on");
    device.take();
    await vi.advanceTimersByTimeAsync(100);
    expect(device.getUserMedia).toHaveBeenCalledTimes(2);
    expect(own.state.get()).toMatchObject({ status: "off", error: { _tag: "CameraUnavailable" } });
  });

  it("gives up on a camera that stays busy", async () => {
    device.failures.push(...Array(3).fill("NotReadableError"));
    const starting = camera().start(device.video);
    await vi.advanceTimersByTimeAsync(5_000);
    await expectError(starting, "CameraUnavailable");
    expect(device.getUserMedia).toHaveBeenCalledTimes(3);
  });
});

describe("a refusal", () => {
  const refuse = (ms: number) =>
    device.getUserMedia.mockImplementationOnce(async () => {
      await vi.advanceTimersByTimeAsync(ms);
      throw new DOMException("no", "NotAllowedError");
    });

  it("at once and without asking is CameraBlocked", async () => {
    device.allow("prompt");
    refuse(5);
    await expectError(camera().start(device.video), "CameraBlocked");
  });

  it("by a person, or already known, is CameraDenied", async () => {
    device.allow("prompt");
    refuse(800);
    await expectError(camera().start(device.video), "CameraDenied");
    device.allow("denied");
    refuse(5);
    await expectError(camera().start(device.video), "CameraDenied");
  });
});
