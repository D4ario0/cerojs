/**
 * Copy text, and report whether the copy succeeded.
 *
 * The browser refuses to copy without HTTPS, or without a click or key press. A UI that always shows "Copied"
 * misleads the user, who finds the failure only on paste. `copy` returns a `ClipboardError` for a refused copy.
 * @module
 */

import * as Ref from "../../state/ref/index.ts";
import { Result, type AsyncResult } from "../../result.ts";
import { TaggedError } from "../../tagged-error.ts";

/** The browser refused to copy, or has no clipboard, such as on a page without HTTPS. */
export class ClipboardError
  extends /* @__PURE__ */ TaggedError("ClipboardError")<{
    cause: unknown;
    message: string;
  }> {}

/**
 * Copy text. Call `copy` from a click or key press handler, because browsers require a user action.
 *
 * @example
 * ```ts
 * import { copy } from "cerojs/browser/clipboard";
 *
 * (await copy(link)).match({
 *   Ok: () => show("Copied"),
 *   ClipboardError: () => show("Copy it by hand"),
 * });
 * ```
 */
export const copy = (text: string): AsyncResult<void, ClipboardError> =>
  Result.try(
    async () => navigator.clipboard.writeText(text),
    (cause) => ClipboardError.make({ cause, message: "The browser did not copy the text" }),
  );

/** The state and action of a copy button, made with {@link copier}. */
export interface Copier {
  /** `true` for a short time after a successful copy. */
  readonly copied: Ref.ReadonlyRef<boolean>;
  /** Copy text. `copied` becomes `true` only if the copy succeeded. */
  readonly copy: (text: string) => AsyncResult<void, ClipboardError>;
}

/**
 * Make a copier. After a successful copy, `copied` is `true` for `ms` milliseconds, 2000 by default. A new copy
 * restarts the timer.
 *
 * `useCopy` is the hook form of `copier`, in `cerojs/browser/clipboard/react` and `cerojs/browser/clipboard/vue`.
 *
 * @example Svelte needs no hook, because `copied` is a store
 * ```svelte
 * <script lang="ts">
 *   import { copier } from "cerojs/browser/clipboard";
 *
 *   const { link }: { link: string } = $props();
 *   const { copied, copy } = copier();
 * </script>
 *
 * <button onclick={() => copy(link)}>{$copied ? "Copied" : "Copy"}</button>
 * ```
 */
export function copier(ms = 2_000): Copier {
  const copied = Ref.make(false);
  let timer: ReturnType<typeof setTimeout> | undefined;
  return {
    copied,
    copy: (text) =>
      copy(text).tap(() => {
        clearTimeout(timer);
        timer = setTimeout(() => copied.set(false), ms);
        copied.set(true);
      }),
  };
}
