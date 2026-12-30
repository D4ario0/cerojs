"use client";
/** Geolocation in React 18 or later. @module */

import { useState } from "react";
import { useValue } from "../../state/ref/react.ts";
import { watch, type Tracked } from "./index.ts";

/**
 * Follow the device position while the component is mounted. The browser asks for permission when the component
 * appears, so render the component after the user chooses to share the location.
 * The hook uses the `options` of the first render.
 *
 * @example
 * ```tsx
 * import { useGeolocation } from "cerojs/browser/geolocation/react";
 *
 * function Here() {
 *   const { position, error } = useGeolocation({ enableHighAccuracy: true });
 *   if (position) return <Map center={position.coords} />;
 *   return <p>{error ? error.message : "Looking for you"}</p>;
 * }
 * ```
 */
export function useGeolocation(options?: PositionOptions): Tracked {
  const [tracked] = useState(() => watch(options));
  return useValue(tracked);
}
