"use client";
/** Permissions in React 18 or later. @module */

import { useMemo } from "react";
import { useValue } from "../../state/ref/react.ts";
import { watch, type Name } from "./index.ts";

/**
 * The permission state, kept up to date: `"granted"`, `"denied"` or `"prompt"`. The value is `undefined` until the
 * browser answers, and stays `undefined` if the browser cannot report the state. The hook never prompts the user.
 *
 * @example
 * ```tsx
 * import { usePermission } from "cerojs/browser/permissions/react";
 *
 * const camera = usePermission("camera");
 * if (camera === "denied") return <p>Allow the camera in the settings of your browser.</p>;
 * ```
 */
export const usePermission = (name: Name): PermissionState | undefined =>
  useValue(useMemo(() => watch(name), [name]));
