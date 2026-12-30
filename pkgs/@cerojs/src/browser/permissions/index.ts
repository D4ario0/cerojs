/**
 * Read the permission state, without prompting the user.
 *
 * The browser remembers a refusal. The browser prompts when you use the feature, such as the camera. So while the
 * state is `"prompt"`, first explain why you need the permission.
 * @module
 */

import { live } from "../../_internal/live.ts";
import type * as Ref from "../../state/ref/index.ts";
import { Result, type AsyncResult } from "../../result.ts";
import { TaggedError } from "../../tagged-error.ts";

/** The browser cannot report the state of this permission. Browsers support different permission names. */
export class PermissionsError
  extends /* @__PURE__ */ TaggedError("PermissionsError")<{
    cause: unknown;
    message: string;
  }> {}

/** The permission names. TypeScript's `PermissionName` type lacks the two clipboard names. */
export type Name = PermissionName | "clipboard-read" | "clipboard-write";

const ask = (name: Name): AsyncResult<PermissionStatus, PermissionsError> =>
  Result.try(
    async () => navigator.permissions.query({ name: name as PermissionName }),
    (cause) =>
      PermissionsError.make({ cause, message: `The browser does not say if "${name}" is allowed` }),
  );

/**
 * The current state: `"granted"`, `"denied"` or `"prompt"`. `query` never prompts the user.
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
 * The state as a `Ref`, which follows the changes that the user makes in the browser settings. The value is
 * `undefined` until the browser answers, and stays `undefined` if the browser cannot report the state.
 *
 * @example Svelte needs no hook, because `watch` returns a store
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
