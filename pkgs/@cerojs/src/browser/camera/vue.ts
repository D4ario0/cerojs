/** The camera in Vue 3.5 or later. @module */

import { onScopeDispose, shallowRef, type ShallowRef } from "vue";
import { useValue } from "../../state/ref/vue.ts";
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
 * ```vue
 * <script setup lang="ts">
 * import { useCamera } from "cerojs/browser/camera/vue";
 *
 * const { video, state, start, setTorch } = useCamera();
 * </script>
 *
 * <template>
 *   <video ref="video" />
 *   <button v-if="state.status === 'off'" @click="start()">Scan</button>
 *   <button v-if="state.torch !== undefined" @click="setTorch(!state.torch)">Torch</button>
 *   <p v-if="state.error">{{ state.error.message }}</p>
 * </template>
 * ```
 */
export function useCamera(): Pick<Camera, "stop" | "setTorch"> & {
  video: ShallowRef<HTMLVideoElement | null>;
  state: Readonly<ShallowRef<CameraState>>;
  start: (options?: CameraOptions) => AsyncResult<void, CameraError>;
} {
  const video = shallowRef<HTMLVideoElement | null>(null);
  const own = camera();
  onScopeDispose(own.stop, true);
  const start = (options?: CameraOptions) => {
    if (!video.value)
      return Result.fromAsync(async () =>
        CameraUnavailable.fail({
          cause: undefined,
          message: 'useCamera: render a <video ref="video"> before you call start',
        }),
      );
    return own.start(video.value, options);
  };
  return { video, state: useValue(own.state), start, stop: own.stop, setTorch: own.setTorch };
}
