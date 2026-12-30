/**
 * Write and read ZIP archives.
 *
 * A "Download all invoices" button is easy with ten invoices. With ten thousand, an archive that you build in
 * memory can crash the server. `Zip.write` returns a stream that adds one file at a time, so you can send it in
 * the response.
 *
 * `Zip.read` needs the whole archive, because it starts from the central directory at the end. It limits the
 * total unpacked size, so a small uploaded file cannot fill your memory.
 *
 * @example
 * ```ts
 * import { Zip } from "cerojs/encoding";
 * import { Stream } from "cerojs/stream";
 *
 * const files = Stream.from(invoices).flatMap(invoice => [
 *   { path: `${invoice.numero}.xml`, content: invoice.xml },
 *   { path: `${invoice.numero}.pdf`, content: invoice.pdf }, // a stream from R2
 * ]);
 * return new Response(Zip.write(files).toReadable());
 * ```
 * @module
 */

export { ZipError } from "./error.ts";
export type { Entry, ZipFile } from "./types.ts";
export { write } from "./write.ts";
export { read } from "./read.ts";
