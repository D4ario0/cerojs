/**
 * Read and write XML.
 *
 * Banks, tax offices and old partners still speak it, and the usual answer is to join strings. That works
 * until a company is called `Smith & Sons`. Describe the document once with `Xml.document`, and get typed
 * values in both directions, with everything escaped.
 *
 * For anything else, such as signatures or a small request body, work with `Xml.Element`. Reading is strict,
 * and refuses DTDs, which is where the known attacks on XML readers come from.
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
