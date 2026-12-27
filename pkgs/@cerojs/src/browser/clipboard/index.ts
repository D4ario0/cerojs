/**
 * Copy text, and know whether the browser did it.
 *
 * The browser refuses without HTTPS, or when nobody pressed anything. A "Copied" that shows anyway is found
 * out when pasting.
 * @module
 */

import * as Ref from "../../state/ref/index.ts";
import { Result, type AsyncResult } from "../../result.ts";
import { TaggedError } from "../../tagged-error.ts";

/** The browser refused, or has no clipboard, as in a page without HTTPS. */
export class ClipboardError
  extends /* @__PURE__ */ TaggedError("ClipboardError")<{
    cause: unknown;
    message: string;
  }> {}

/**
 * Copy text. Call it from a click or a key press, as browsers ask for one.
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

/** The state of a copy button, made with {@link copier}. */
export interface Copier {
  /** `true` for a moment after copying. */
  readonly copied: Ref.ReadonlyRef<boolean>;
  /** Copy text. `copied` changes only if the browser did it. */
  readonly copy: (text: string) => AsyncResult<void, ClipboardError>;
}

/**
 * Copy text and say so for a moment, 2 seconds by default. Copying again starts the time over.
 *
 * `useCopy` is this as a hook, in `cerojs/browser/clipboard/react` and `/vue`.
 *
 * @example Svelte needs no hook, since `copied` is a store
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
