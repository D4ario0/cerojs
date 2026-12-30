/**
 * Send content to another app with the share menu of the device, such as to a chat, mail or a nearby phone.
 *
 * Many computers have no share menu. A user who closes the menu did not cause a real failure. `share` returns
 * `ShareUnavailable` for the first case, so you can offer to copy the link. It returns `ShareCancelled` for the
 * second case, so you can do nothing.
 * @module
 */

import { Result, type AsyncResult } from "../../result.ts";
import { TaggedError } from "../../tagged-error.ts";

/** The user closed the share menu without choosing. Usually you show no message. */
export class ShareCancelled
  extends /* @__PURE__ */ TaggedError("ShareCancelled")<{ cause: unknown }> {}

/**
 * The browser cannot share the content, so offer another way. Possible causes:
 *
 * - the browser has no share menu, as on many computers,
 * - the browser does not accept the data or files,
 * - no click started the call, or
 * - the menu failed to open.
 */
export class ShareUnavailable
  extends /* @__PURE__ */ TaggedError("ShareUnavailable")<{
    message: string;
    cause?: unknown;
  }> {}

/** The content to share. Set at least one field. Without one, `share` fails with `ShareUnavailable`. */
export interface Shared {
  readonly title?: string;
  readonly text?: string;
  readonly url?: string;
  /** Files such as images, PDF and text. Each browser accepts a different set of file types. */
  readonly files?: File[];
}

/**
 * Open the share menu. `share` succeeds when the user chose an app. It does not mean that the user sent the content.
 *
 * Call `share` from a click handler, with the content ready. If you fetch a file between the click and the call,
 * some browsers no longer treat the call as part of the click.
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
    // Browsers without file sharing lack `canShare`, and would share without the files.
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
