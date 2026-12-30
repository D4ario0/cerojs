/** Geolocation in Vue 3.5 or later. @module */

import type { ShallowRef } from "vue";
import { useValue } from "../../state/ref/vue.ts";
import { watch, type Tracked } from "./index.ts";

/**
 * Follow the device position while the component is mounted. The browser asks for permission when the component
 * appears, so render the component after the user chooses to share the location.
 *
 * @example
 * ```vue
 * <script setup lang="ts">
 * import { useGeolocation } from "cerojs/browser/geolocation/vue";
 *
 * const here = useGeolocation({ enableHighAccuracy: true });
 * </script>
 *
 * <template>
 *   <Map v-if="here.position" :center="here.position.coords" />
 *   <p v-else>{{ here.error ? here.error.message : "Looking for you" }}</p>
 * </template>
 * ```
 */
export const useGeolocation = (options?: PositionOptions): Readonly<ShallowRef<Tracked>> =>
  useValue(watch(options));
