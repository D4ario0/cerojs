"use client";
/** The camera in React 18 or later. @module */

import { useCallback, useEffect, useRef, useState, type RefObject } from "react";
import { useValue } from "../../state/ref/react.ts";
import { Result, type AsyncResult } from "../../result.ts";
import {
  camera,
  CameraUnavailable,
  type Camera,
  type CameraError,
  type CameraOptions,
  type CameraState,
} from "./index.ts";

/**
 * A camera for a `<video>`. The camera stops when the component unmounts. Pass `video` as the `ref` of the
 * `<video>`, and call `start`. Without a rendered `<video>`, `start` gives a `CameraUnavailable`.
 *
 * @example
 * ```tsx
 * import { useCamera } from "cerojs/browser/camera/react";
 *
 * function Scanner() {
 *   const { video, status, torch, error, start, setTorch } = useCamera();
 *   return (
 *     <>
 *       <video ref={video} />
 *       {status === "off" && <button onClick={() => start()}>Scan</button>}
 *       {torch !== undefined && <button onClick={() => setTorch(!torch)}>Torch</button>}
 *       {error && <p>{error.message}</p>}
 *     </>
 *   );
 * }
 * ```
 */
export function useCamera(): CameraState &
  Pick<Camera, "stop" | "setTorch"> & {
    video: RefObject<HTMLVideoElement | null>;
    start: (options?: CameraOptions) => AsyncResult<void, CameraError>;
  } {
  const video = useRef<HTMLVideoElement>(null);
  const [own] = useState(camera);
  useEffect(() => own.stop, [own]);
  const start = useCallback(
    (options?: CameraOptions) => {
      if (!video.current)
        return Result.fromAsync(async () =>
          CameraUnavailable.fail({
            cause: undefined,
            message: "useCamera: render a <video ref={video}> before you call start",
          }),
        );
      return own.start(video.current, options);
    },
    [own],
  );
  return { ...useValue(own.state), video, start, stop: own.stop, setTorch: own.setTorch };
}
