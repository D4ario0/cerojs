import { Result } from "../../result.ts";
import { SchemaError, type StandardSchemaV1 } from "../../schema.ts";
import { writing, type NotWritable } from "../not-writable.ts";
import { Element } from "./element.ts";
import type { XmlError } from "./error.ts";
import { parse, type ParseOptions } from "./parse.ts";

type Kind = "text" | "attribute" | "content" | "element" | "list";

/** One part of a document: its kind in XML, such as attribute or list, and the type of its value. */
export interface Part<Value, K extends Kind = Kind, Optional extends boolean = boolean> {
  // XML names cannot contain "~", so a part is never mistaken for a map of fields.
  readonly "~kind": K;
  readonly "~optional": Optional;
  readonly "~fields"?: Fields | undefined;
  readonly "~item"?: Part<any> | undefined;
  /** Only for type inference. */
  readonly "~value"?: Value;
}

/** Parts by name, in document order. */
export type Fields = { readonly [name: string]: Part<any> };

type Flat<T> = { [K in keyof T]: T[K] } & {};
type OptionalKeys<F extends Fields> = {
  [K in keyof F]: F[K]["~optional"] extends true ? K : never;
}[keyof F];
type ValueOf<P> = P extends Part<infer Value> ? Value : never;
type FieldValues<F extends Fields> = Flat<
  { [K in Exclude<keyof F, OptionalKeys<F>>]: ValueOf<F[K]> } & {
    [K in OptionalKeys<F>]?: ValueOf<F[K]> | undefined;
  }
>;

/** The value of a document or part. */
export type Infer<D> = D extends Document<infer Value> ? Value : ValueOf<D>;

const part = <Value, K extends Kind>(
  kind: K,
  more?: { "~fields"?: Fields; "~item"?: Part<any> },
): Part<Value, K, false> => ({ "~kind": kind, "~optional": false, ...more });

/** A child element with text inside: `<total>9.50</total>`. */
export const text = (): Part<string, "text", false> => part("text");

/** An attribute of the element: `<order id="7">`. */
export const attribute = (): Part<string, "attribute", false> => part("attribute");

/** The text directly inside the element, when it also has attributes: `<field name="a">this</field>`. */
export const content = (): Part<string, "content", false> => part("content");

/** A child element that has its own parts. */
export const element = <F extends Fields>(fields: F): Part<FieldValues<F>, "element", false> =>
  part("element", { "~fields": fields });

/** A child element that repeats zero or more times. Pass the parts of the child element, or `text()`. */
export function list<F extends Fields>(item: F): Part<FieldValues<F>[], "list", false>;
export function list<Value>(
  item: Part<Value, "text" | "element", false>,
): Part<Value[], "list", false>;
export function list(item: Fields | Part<any>): Part<any, "list", false> {
  return part("list", { "~item": "~kind" in item ? (item as Part<any>) : element(item as Fields) });
}

/** Mark a child element or attribute that can be missing. The value of a missing one is `undefined`. */
export const optional = <Value, K extends "text" | "attribute" | "element">(
  inner: Part<Value, K, false>,
): Part<Value, K, true> => ({ ...inner, "~optional": true });

/** A document layout that {@link document} creates. */
export interface Document<Value> {
  /**
   * Build the root {@link Element}. Child elements follow the order of the definition, not the property order of
   * `value`. To get text, call `canonical()` on the element. A missing required part gives a `NotWritable`.
   */
  encode(value: Value): Result<Element, NotWritable>;
  /**
   * Read the document from text, or from a parsed {@link Element}. `decode` ignores elements that the definition
   * does not have. It compares element names without prefixes, but attribute names with prefixes. It trims
   * whitespace around element text, not around attribute values.
   *
   * @returns An `XmlError` if the text is not well-formed. A `SchemaError` for a wrong root element, or for every
   *   part that is missing or appears more than once.
   */
  decode(input: string | Element, options?: ParseOptions): Result<Value, XmlError | SchemaError>;
}

/**
 * Describe a document once, to write and read it. TypeScript infers the value type from the definition. A
 * misspelled or missing property in a value does not compile.
 *
 * Every value is text: the definition describes only the structure. To validate formats and amounts, use `Schema`.
 *
 * @param name - The name of the root element.
 * @param fields - The parts of the root element, in the order in which `encode` writes them.
 *
 * @example
 * ```ts
 * import { Xml } from "cerojs/encoding";
 *
 * const Order = Xml.document("order", {
 *   id: Xml.attribute(),
 *   customer: Xml.element({
 *     name: Xml.text(),
 *     email: Xml.optional(Xml.text()),
 *   }),
 *   line: Xml.list({
 *     sku: Xml.text(),
 *     total: Xml.text(),
 *   }),
 * });
 * type Order = Xml.Infer<typeof Order>;
 *
 * const xml = Order.encode({
 *   id: "7",
 *   customer: { name: "Ada" },
 *   line: [{ sku: "A1", total: "9.50" }],
 * }).flatMap(element => element.canonical());
 * // Ok('<order id="7"><customer><name>Ada</name></customer><line><sku>A1</sku><total>9.50</total></line></order>')
 *
 * const order = xml.flatMap(text => Order.decode(text)); // Result<Order, XmlError | SchemaError>
 * ```
 */
export function document<F extends Fields>(name: string, fields: F): Document<FieldValues<F>> {
  return {
    encode: (value) => writing("XML", () => write(name, fields, value, name)),
    decode: (input, options) => {
      const parsed = typeof input === "string" ? parse(input, options) : Result.ok(input);
      if (!parsed.ok) return parsed;
      const root = parsed.value;
      const issues: StandardSchemaV1.Issue[] = [];
      if (root.local !== localName(name))
        issues.push({ message: `expected <${name}>, got <${root.name}>` });
      const value = issues.length === 0 ? read(root, fields, [name], issues) : undefined;
      if (issues.length > 0) return Result.error(SchemaError.from(issues));
      return Result.ok(value as FieldValues<F>) as Result<FieldValues<F>, never>;
    },
  };
}

const localName = (name: string) => name.slice(name.indexOf(":") + 1);

function write(
  name: string,
  fields: Fields,
  value: Readonly<Record<string, any>>,
  path: string,
): Element {
  const out = new Element(name);
  for (const [key, field] of Object.entries(fields)) {
    const given = value[key];
    if (given === undefined) {
      if (field["~optional"]) continue;
      throw new TypeError(`${path}.${key} is missing`);
    }
    switch (field["~kind"]) {
      case "attribute":
        out.attr(key, given);
        break;
      case "content":
        out.addText(given);
        break;
      case "list":
        for (const item of given) out.add(child(key, field["~item"]!, item, path));
        break;
      default:
        out.add(child(key, field, given, path));
    }
  }
  return out;
}

const child = (key: string, field: Part<any>, value: any, path: string): Element =>
  field["~fields"]
    ? write(key, field["~fields"], value, `${path}.${key}`)
    : Element.leaf(key, value);

function read(
  from: Element,
  fields: Fields,
  path: readonly PropertyKey[],
  issues: StandardSchemaV1.Issue[],
): Record<string, unknown> {
  const out: Record<string, unknown> = {};
  for (const [key, field] of Object.entries(fields)) {
    const here = [...path, key];
    const value = (found: Element, inner: Part<any>, at: readonly PropertyKey[]) =>
      inner["~fields"] ? read(found, inner["~fields"], at, issues) : found.value();

    if (field["~kind"] === "content") {
      out[key] = from.value();
    } else if (field["~kind"] === "attribute") {
      const found = from.getAttr(key);
      if (found !== undefined) out[key] = found;
      else if (!field["~optional"]) issues.push({ path: here, message: "missing attribute" });
    } else {
      const found = from.getAll(localName(key));
      if (field["~kind"] === "list")
        out[key] = found.map((item, index) => value(item, field["~item"]!, [...here, index]));
      else if (found.length > 1)
        issues.push({ path: here, message: `expected one element, got ${found.length}` });
      else if (found[0]) out[key] = value(found[0], field, here);
      else if (!field["~optional"]) issues.push({ path: here, message: "missing element" });
    }
  }
  return out;
}
