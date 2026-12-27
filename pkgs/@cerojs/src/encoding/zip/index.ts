/**
 * Write and read ZIP archives.
 *
 * A "Download all invoices" button is easy with ten. With ten thousand, an archive built in memory takes the
 * server down. Here writing is a stream: one file at a time, straight into the response.
 *
 * Reading works from the central directory at the end of the archive, once it is all there, not while it
 * arrives. It has a limit for what comes out, so a small file that someone uploads cannot fill your memory.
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
