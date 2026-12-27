"use client";
/** Geolocation in React 18 or later. @module */

import { useState } from "react";
import { useValue } from "../../state/ref/react.ts";
import { watch, type Tracked } from "./index.ts";

/**
 * Follow the device while the component is there. The browser asks the user when it appears, so render it
 * after they choose to share where they are. The options are those of the first render.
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
