/**
 * Know what the user allowed, without asking.
 *
 * You get one chance, since a "no" is remembered. The browser asks when you use the thing itself, so show why
 * you need it while the answer is still `"prompt"`.
 * @module
 */

import { live } from "../../_internal/live.ts";
import type * as Ref from "../../state/ref/index.ts";
import { Result, type AsyncResult } from "../../result.ts";
import { TaggedError } from "../../tagged-error.ts";

/** The browser does not say. Not every one knows every name. */
export class PermissionsError
  extends /* @__PURE__ */ TaggedError("PermissionsError")<{
    cause: unknown;
    message: string;
  }> {}

/** What to ask about. The two of the clipboard are missing in the types of TypeScript. */
export type Name = PermissionName | "clipboard-read" | "clipboard-write";

const ask = (name: Name): AsyncResult<PermissionStatus, PermissionsError> =>
  Result.try(
    async () => navigator.permissions.query({ name: name as PermissionName }),
    (cause) =>
      PermissionsError.make({ cause, message: `The browser does not say if "${name}" is allowed` }),
  );

/**
 * The state now: `"granted"`, `"denied"` or `"prompt"`. It never asks the user.
 *
 * @example
 * ```ts
 * import { query } from "cerojs/browser/permissions";
 *
 * await query("camera"); // Ok("prompt")
 * ```
 */
export const query = (name: Name): AsyncResult<PermissionState, PermissionsError> =>
  ask(name).map((status) => status.state);

/**
 * The state as a `Ref`, which follows what the user changes in the settings of the browser. It is
 * `undefined` until the browser answers, and stays so if it does not say.
 *
 * @example Svelte needs no hook, since what `watch` gives is a store
 * ```svelte
 * <script lang="ts">
 *   import { watch } from "cerojs/browser/permissions";
 *
 *   const camera = watch("camera");
 * </script>
 *
 * {#if $camera === "denied"}
 *   <p>Allow the camera in the settings of your browser.</p>
 * {/if}
 * ```
 */
export const watch = (name: Name): Ref.ReadonlyRef<PermissionState | undefined> =>
  live<PermissionState | undefined>(undefined, (set) => {
    let status: PermissionStatus | undefined;
    let stopped = false;
    const update = () => set(status!.state);
    void ask(name).then((answer) => {
      if (stopped || !answer.ok) return;
      status = answer.value;
      status.addEventListener("change", update);
      update();
    });
    return () => {
      stopped = true;
      status?.removeEventListener("change", update);
    };
  });
