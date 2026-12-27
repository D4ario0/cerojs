/**
 * Hand something to another app with the menu of the device: a chat, the mail, a nearby phone.
 *
 * Many computers have no such menu, and closing it is not a failure. Both have a name here, so you can offer
 * to copy the link in one case, and do nothing in the other.
 * @module
 */

import { Result, type AsyncResult } from "../../result.ts";
import { TaggedError } from "../../tagged-error.ts";

/** The user closed the menu without choosing. Usually there is nothing to tell them. */
export class ShareCancelled
  extends /* @__PURE__ */ TaggedError("ShareCancelled")<{ cause: unknown }> {}

/**
 * The browser cannot share this: it has no such menu, as on many computers, it does not take these files,
 * or it was not called from a click. Offer another way.
 */
export class ShareUnavailable
  extends /* @__PURE__ */ TaggedError("ShareUnavailable")<{
    message: string;
    cause?: unknown;
  }> {}

/** At least one of them. */
export interface Shared {
  readonly title?: string;
  readonly text?: string;
  readonly url?: string;
  /** Images, PDF, text and a few more. What is accepted depends on the browser. */
  readonly files?: File[];
}

/**
 * Open the menu to share. It succeeds when the user chose an app, which does not mean that they sent it.
 *
 * Call it from a click, with everything ready: if you fetch the file in between, some browsers no longer
 * count it as one.
 *
 * @example
 * ```ts
 * import { share } from "cerojs/browser/share";
 *
 * const file = new File([pdf], "001-001-000000123.pdf", { type: "application/pdf" });
 *
 * (await share({ title: "Invoice 123", files: [file] })).match({
 *   Ok: () => {},
 *   ShareCancelled: () => {},
 *   ShareUnavailable: () => download(file.name, file),
 * });
 * ```
 */
export function share(what: Shared): AsyncResult<void, ShareCancelled | ShareUnavailable> {
  return Result.fromAsync(async (): Promise<Result<void, ShareCancelled | ShareUnavailable>> => {
    const { navigator } = globalThis as { navigator?: Partial<Navigator> };
    if (!navigator?.share)
      return ShareUnavailable.fail({ message: "This browser has no menu to share" });
    // Browsers from before files could be shared do not have `canShare`, and would leave them out.
    if (navigator.canShare ? !navigator.canShare(what) : what.files) {
      return ShareUnavailable.fail({ message: "This browser cannot share this" });
    }
    try {
      await navigator.share(what);
      return Result.ok();
    } catch (cause) {
      const cancelled = cause instanceof DOMException && cause.name === "AbortError";
      return Result.error(
        cancelled
          ? ShareCancelled.make({ cause })
          : ShareUnavailable.make({ message: "The browser did not open the menu to share", cause }),
      );
    }
  });
}
