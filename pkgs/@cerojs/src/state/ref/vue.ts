/** `Ref` in Vue 3.5 or later. @module */

import { onScopeDispose, shallowRef, type ShallowRef } from "vue";
import type { ReadonlyRef } from "./index.ts";

/**
 * The value of a `Ref`, as a Vue ref that follows it. Change it with the `Ref` itself.
 *
 * @example
 * ```vue
 * <script setup lang="ts">
 * import { Ref } from "cerojs/state";
 * import { useValue } from "cerojs/state/ref/vue";
 *
 * const count = Ref.make(0);
 * const shown = useValue(count);
 * </script>
 *
 * <template>
 *   <button @click="count.update(n => n + 1)">{{ shown }}</button>
 * </template>
 * ```
 */
export function useValue<A>(ref: ReadonlyRef<A>): Readonly<ShallowRef<A>> {
  const value = shallowRef(ref.get()) as ShallowRef<A>;
  // Vue does not dispose of components on a server, so this would never stop.
  if (typeof window !== "undefined")
    onScopeDispose(
      ref.subscribe((next) => (value.value = next)),
      true,
    );
  return value;
}
