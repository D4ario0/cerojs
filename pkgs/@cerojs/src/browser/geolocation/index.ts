/**
 * Where the device is.
 *
 * The browser asks the user the first time, so do it when they press something that needs it: someone who is
 * asked as the page opens says no, and that is remembered. It works only over HTTPS or on localhost.
 * @module
 */

import { live } from "../../_internal/live.ts";
import type * as Ref from "../../state/ref/index.ts";
import { Result, type AsyncResult } from "../../result.ts";
import { TaggedError } from "../../tagged-error.ts";

/** The user said no, or the page is not allowed to ask. */
export class LocationDenied
  extends /* @__PURE__ */ TaggedError("LocationDenied")<{ message: string }> {}

/** The device does not know where it is, or the browser has no geolocation, as in a page without HTTPS. */
export class LocationUnavailable
  extends /* @__PURE__ */ TaggedError("LocationUnavailable")<{ message: string }> {}

/** There was no answer within `timeout`. */
export class LocationTimeout
  extends /* @__PURE__ */ TaggedError("LocationTimeout")<{ message: string }> {}

export type LocationError = LocationDenied | LocationUnavailable | LocationTimeout;

/** The browser waits forever by default. The time the user takes to answer does not count. */
const DEFAULTS: PositionOptions = { timeout: 10_000 };

const failure = ({ code, message }: GeolocationPositionError): LocationError =>
  code === 1
    ? LocationDenied.make({ message })
    : code === 3
      ? LocationTimeout.make({ message })
      : LocationUnavailable.make({ message });

const missing = () =>
  LocationUnavailable.make({ message: "This page has no geolocation. It needs HTTPS" });

/**
 * Where the device is now.
 *
 * @param options - Those of the browser. `timeout` is 10 seconds unless you set it.
 * @example
 * ```ts
 * import { locate } from "cerojs/browser/geolocation";
 *
 * (await locate({ enableHighAccuracy: true })).match({
 *   Ok: ({ coords }) => showNearby(coords.latitude, coords.longitude),
 *   LocationDenied: () => askForTheCity(),
 *   LocationUnavailable: () => askForTheCity(),
 *   LocationTimeout: () => show("Try again near a window"),
 * });
 * ```
 */
export const locate = (
  options?: PositionOptions,
): AsyncResult<GeolocationPosition, LocationError> =>
  Result.fromAsync(
    new Promise<Result<GeolocationPosition, LocationError>>((resolve) => {
      if (!navigator.geolocation) return resolve(Result.error(missing()));
      navigator.geolocation.getCurrentPosition(
        (position) => resolve(Result.ok(position)),
        (error) => resolve(Result.error(failure(error))),
        { ...DEFAULTS, ...options },
      );
    }),
  );

/** Both are missing until the first answer. After a failure `position` is still the last one known. */
export interface Tracked {
  readonly position?: GeolocationPosition;
  readonly error?: LocationError;
}

/**
 * Follow the device, as a `Ref`. It uses the battery only while someone listens. A failure does not end it:
 * `error` goes away with the next position.
 *
 * @example Svelte needs no hook, since what `watch` gives is a store. It stops with the component
 * ```svelte
 * <script lang="ts">
 *   import { watch } from "cerojs/browser/geolocation";
 *
 *   const here = watch({ enableHighAccuracy: true });
 * </script>
 *
 * {#if $here.position}
 *   <p>{$here.position.coords.latitude}, {$here.position.coords.longitude}</p>
 * {:else}
 *   <p>{$here.error?.message ?? "Looking for you"}</p>
 * {/if}
 * ```
 */
export const watch = (options?: PositionOptions): Ref.ReadonlyRef<Tracked> => {
  let last: Tracked = {};
  return live(last, (set) => {
    const update = (next: Tracked) => set((last = next));
    let id: number | undefined;
    let stopped = false;
    // Not at once, so that a page made by a server is the same at first.
    queueMicrotask(() => {
      if (stopped) return;
      if (!navigator.geolocation) return update({ error: missing() });
      id = navigator.geolocation.watchPosition(
        (position) => update({ position }),
        (error) => update({ ...last, error: failure(error) }),
        { ...DEFAULTS, ...options },
      );
    });
    return () => {
      stopped = true;
      if (id !== undefined) navigator.geolocation.clearWatch(id);
    };
  });
};
