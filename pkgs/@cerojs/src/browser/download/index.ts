/**
 * Save data that the page made as a file on the device of the user.
 *
 * Hand-written code needs a hidden link, an object URL for the data, and a later release of the URL. `download`
 * does this in one call, for text, bytes, a `Blob` or a `Stream` of bytes.
 * @module
 */

import { Result, type AsyncResult } from "../../result.ts";
import { TaggedError } from "../../tagged-error.ts";

/** There is no page to download from, such as on a server, or the browser refused. */
export class DownloadUnavailable
  extends /* @__PURE__ */ TaggedError("DownloadUnavailable")<{
    message: string;
    cause: unknown;
  }> {}

/** The part of `Stream` that `download` uses, so a page without streams does not load `Stream`. */
interface Bytes<Err> {
  toArray(): AsyncResult<Uint8Array<ArrayBuffer>[], Err>;
}

/** Some browsers read the file some time after the click, so the object URL must stay valid. */
const LIFETIME = 60_000;

/**
 * Save a file, as if the user followed a download link. The browser decides the folder, and can change the name if a
 * file with that name exists.
 *
 * `Ok` means that `download` clicked the link. It does not mean that the user kept the file.
 *
 * For a `Stream` of bytes, such as `Zip.write(files)`, `download` first reads the whole stream. `download` returns a
 * stream failure to you. The whole file must fit in memory: for a large file, link to the server instead.
 *
 * @param name - The name with its extension.
 * @param content - Text, bytes, a `Blob`, or a `Stream` of bytes.
 *
 * @example
 * ```ts
 * import { download } from "cerojs/browser/download";
 *
 * download("orders.csv", yield* Orders.encode(orders));
 *
 * (await download("invoices.zip", Zip.write(files))).match({
 *   Ok: () => show("Saved"),
 *   ZipError: e => show(e.message),
 *   DownloadUnavailable: e => show(e.message),
 * });
 * ```
 */
export function download(
  name: string,
  content: string | Uint8Array<ArrayBuffer> | Blob,
): Result<void, DownloadUnavailable>;
export function download<Err>(
  name: string,
  content: Bytes<Err>,
): AsyncResult<void, Err | DownloadUnavailable>;
export function download(
  name: string,
  content: string | Uint8Array<ArrayBuffer> | Blob | Bytes<unknown>,
): AsyncResult<void, unknown> | Result<void, unknown> {
  return typeof content === "object" && "toArray" in content
    ? content.toArray().flatMap((parts) => save(name, parts))
    : save(name, [content]);
}

const save = (name: string, parts: BlobPart[]): Result<void, DownloadUnavailable> =>
  Result.try(
    () => click(name, parts),
    (cause: unknown) =>
      DownloadUnavailable.make({ message: "This is not a page that can download", cause }),
  );

function click(name: string, parts: BlobPart[]): void {
  // With a known type, such as an image type, a phone may open the file instead of saving it.
  const url = URL.createObjectURL(new Blob(parts, { type: "application/octet-stream" }));
  const link = document.createElement("a");
  link.href = url;
  link.download = name;
  link.hidden = true;
  document.body.append(link);
  link.click();
  link.remove();
  setTimeout(() => URL.revokeObjectURL(url), LIFETIME);
}
