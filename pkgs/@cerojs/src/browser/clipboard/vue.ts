/** Copying in Vue 3.5 or later. @module */

import type { ShallowRef } from "vue";
import { useValue } from "../../state/ref/vue.ts";
import type { AsyncResult } from "../../result.ts";
import { copier, type ClipboardError } from "./index.ts";

/**
 * The state and action of a copy button. After a successful copy, `copied` is `true` for `ms` milliseconds, 2000 by
 * default.
 *
 * @example
 * ```vue
 * <script setup lang="ts">
 * import { useCopy } from "cerojs/browser/clipboard/vue";
 *
 * const { link } = defineProps<{ link: string }>();
 * const { copied, copy } = useCopy();
 * </script>
 *
 * <template>
 *   <button @click="copy(link)">{{ copied ? "Copied" : "Copy" }}</button>
 * </template>
 * ```
 */
export function useCopy(ms?: number): {
  copied: Readonly<ShallowRef<boolean>>;
  copy: (text: string) => AsyncResult<void, ClipboardError>;
} {
  const { copied, copy } = copier(ms);
  return { copied: useValue(copied), copy };
}
