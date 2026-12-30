/**
 * Get the location of the device, once or continuously.
 *
 * The browser asks the user for permission the first time. So request the location when the user presses a control
 * that needs it. A user who sees the question when the page opens often refuses, and the browser remembers the
 * refusal. Geolocation works only over HTTPS or on localhost.
 * @module
 */

import { live } from "../../_internal/live.ts";
import type * as Ref from "../../state/ref/index.ts";
import { Result, type AsyncResult } from "../../result.ts";
import { TaggedError } from "../../tagged-error.ts";

/** The user refused to share the location, or the page is not allowed to ask. */
export class LocationDenied
  extends /* @__PURE__ */ TaggedError("LocationDenied")<{ message: string }> {}

/** The device cannot determine its location, or the browser has no geolocation, as on a page without HTTPS. */
export class LocationUnavailable
  extends /* @__PURE__ */ TaggedError("LocationUnavailable")<{ message: string }> {}

/** The device gave no position within `timeout`. */
export class LocationTimeout
  extends /* @__PURE__ */ TaggedError("LocationTimeout")<{ message: string }> {}

export type LocationError = LocationDenied | LocationUnavailable | LocationTimeout;

/** The browser waits forever by default. The time of the permission prompt does not count toward `timeout`. */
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
 * Get the current position of the device.
 *
 * @param options - The browser `PositionOptions`. `timeout` defaults to 10 seconds.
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

/** Both fields are absent until the first answer. After a failure, `position` keeps the last known position. */
export interface Tracked {
  readonly position?: GeolocationPosition;
  readonly error?: LocationError;
}

/**
 * Follow the device position, as a `Ref`. The browser watches the position only while the `Ref` has a subscriber. A
 * failure does not end the watch: the next position removes `error`.
 *
 * @example Svelte needs no hook, because `watch` returns a store. The watch stops with the component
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
    // Start later, so the first render in the page matches the server render.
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
