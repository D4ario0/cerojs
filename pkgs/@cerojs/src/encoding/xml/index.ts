/**
 * Read and write XML.
 *
 * Banks, tax offices and older partner systems still use XML. Code that joins strings produces invalid XML when
 * a company is called `Smith & Sons`. Describe the document once with `Xml.document`. You then write and read
 * typed values, and writing escapes special characters.
 *
 * For other tasks, such as signatures or a small request body, use `Xml.Element`. `Xml.parse` is strict. It
 * rejects DTDs, which enable the known attacks on XML readers.
 *
 * @example
 * ```ts
 * import { Xml } from "cerojs/encoding";
 *
 * const Payment = Xml.document("payment", {
 *   method: Xml.text(),
 *   total: Xml.text(),
 * });
 *
 * Payment.decode("<payment><method>cash</method></payment>").match({
 *   Ok: payment => payment.total,
 *   XmlError: e => e.message,
 *   SchemaError: e => e.message, // "payment.total: missing element"
 * });
 *
 * Xml.parse("<a><b>1</b></a>").map(root => root.get("b")?.value()); // Ok("1")
 * ```
 * @module
 */

export {
  attribute,
  content,
  document,
  element,
  list,
  optional,
  text,
  type Document,
  type Fields,
  type Infer,
  type Part,
} from "./document.ts";
export { Element } from "./element.ts";
export { XmlError } from "./error.ts";
export { parse, type ParseOptions } from "./parse.ts";
