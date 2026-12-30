/** Saved values in Vue 3.5 or later. @module */

import {
  computed,
  getCurrentInstance,
  onMounted,
  onScopeDispose,
  shallowRef,
  type ShallowRef,
  type WritableComputedRef,
} from "vue";
import { stored, type Options } from "./index.ts";

/**
 * A Vue ref saved in the browser with {@link stored}. All components that use the key share the value. With
 * `localStorage`, the value also reaches other tabs and the next visit. The ref works with `v-model`. Replace
 * objects instead of mutating them.
 *
 * In a component, the ref holds `initial` until Vue mounts the component, so the page matches the server render.
 *
 * @example
 * ```vue
 * <script setup lang="ts">
 * import { useStored } from "cerojs/browser/storage/vue";
 *
 * const theme = useStored<"light" | "dark">("app:theme", "light");
 * </script>
 *
 * <template>
 *   <select v-model="theme"><option>light</option><option>dark</option></select>
 * </template>
 * ```
 */
export function useStored<A>(key: string, initial: A, options?: Options): WritableComputedRef<A> {
  const ref = stored(key, initial, options);
  const value = shallowRef(initial) as ShallowRef<A>;
  let stop: (() => void) | undefined;
  const start = () => {
    stop = ref.subscribe((saved) => (value.value = saved));
  };
  if (getCurrentInstance()) onMounted(start); // never runs on a server
  else if (typeof window !== "undefined") start();
  onScopeDispose(() => stop?.(), true);
  return computed({
    get: () => value.value,
    set(next) {
      ref.set(next);
      value.value = next; // before the mount, no subscription updates `value`
    },
  });
}
