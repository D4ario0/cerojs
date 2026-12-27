/** Geolocation in Vue 3.5 or later. @module */

import type { ShallowRef } from "vue";
import { useValue } from "../../state/ref/vue.ts";
import { watch, type Tracked } from "./index.ts";

/**
 * Follow the device while the component is there. The browser asks the user when it appears, so render it
 * after they choose to share where they are.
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
