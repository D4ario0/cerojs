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
 * A Vue ref that is saved in the browser as {@link stored} does: it is there on the next visit, and in
 * every component and tab that uses the key. Works with `v-model`. Replace objects instead of changing them.
 *
 * In a component it is `initial` until it is mounted, so that the page matches what a server rendered.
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
      value.value = next; // before it is mounted, nothing else does
    },
  });
}
