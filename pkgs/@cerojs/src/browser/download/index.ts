/**
 * Save something the page made as a file of the user.
 *
 * By hand it takes a hidden link, an address for the data, and remembering to release it. Here it is one call,
 * for text, bytes, a `Blob` or a stream.
 * @module
 */

import { Result, type AsyncResult } from "../../result.ts";
import { TaggedError } from "../../tagged-error.ts";

/** There is no page to download from, as on a server, or the browser refused. */
export class DownloadUnavailable
  extends /* @__PURE__ */ TaggedError("DownloadUnavailable")<{
    message: string;
    cause: unknown;
  }> {}

/** The part of a `Stream` that is used, so that a page without one does not load it. */
interface Bytes<Err> {
  toArray(): AsyncResult<Uint8Array<ArrayBuffer>[], Err>;
}

/** Some browsers read the file a while after the click, so its address has to last. */
const LIFETIME = 60_000;

/**
 * Save a file, as if the user had followed a link to it. The browser decides where, and can change the name
 * if there is one already.
 *
 * It cannot tell whether the user kept the file, only that the browser took it.
 *
 * A `Stream` of bytes, such as `Zip.write(files)`, is read first, and its failure is what you get back. The
 * whole file has to fit in memory: for a large one, link to the server.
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
  // With a type it knows, such as an image, a phone may open the file instead of saving it.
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
