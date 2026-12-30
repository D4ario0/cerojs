/** Permissions in Vue 3.5 or later. @module */

import type { ShallowRef } from "vue";
import { useValue } from "../../state/ref/vue.ts";
import { watch, type Name } from "./index.ts";

/**
 * The permission state, kept up to date: `"granted"`, `"denied"` or `"prompt"`. The value is `undefined` until the
 * browser answers, and stays `undefined` if the browser cannot report the state. The hook never prompts the user.
 *
 * @example
 * ```vue
 * <script setup lang="ts">
 * import { usePermission } from "cerojs/browser/permissions/vue";
 *
 * const camera = usePermission("camera");
 * </script>
 *
 * <template>
 *   <p v-if="camera === 'denied'">Allow the camera in the settings of your browser.</p>
 * </template>
 * ```
 */
export const usePermission = (name: Name): Readonly<ShallowRef<PermissionState | undefined>> =>
  useValue(watch(name));
