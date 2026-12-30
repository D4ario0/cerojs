"use client";
/** `Ref` in React 18 or later. @module */

import { useSyncExternalStore } from "react";
import type { ReadonlyRef } from "./index.ts";

/**
 * The value of a `Ref`. The component renders again when the value changes. To follow only a part of the value,
 * create a mapped `Ref` once, outside the component: `const count = cart.map(cart => cart.items.length)`.
 *
 * @example
 * ```tsx
 * import { useValue } from "cerojs/state/ref/react";
 *
 * const Total = () => <p>{useValue(count)}</p>;
 * ```
 */
export const useValue = <A>(ref: ReadonlyRef<A>): A =>
  useSyncExternalStore(ref.subscribe, ref.get, ref.get);
