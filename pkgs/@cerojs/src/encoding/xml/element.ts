import { Result } from "../../result.ts";
import { findInvalid, NCNAME, QNAME, quote } from "./chars.ts";
import { messageOf } from "../not-writable.ts";
import { XmlError } from "./error.ts";

/** Namespace declarations in scope, prefix to URI. */
export type Scope = ReadonlyMap<string, string>;

/**
 * An XML element: a name, attributes and children. {@link parse} returns one, and you can build your
 * own with the chainable methods, which change the element. For a document whose structure you know,
 * use {@link document} instead.
 *
 * `get`, `getAll` and `find` take a name without its prefix, since the same document can come with
 * other prefixes. Check `uri` when the namespace matters.
 *
 * @example
 * ```ts
 * import { Xml } from "cerojs/encoding";
 *
 * const order = new Xml.Element("p:order")
 *   .attr("xmlns:p", "urn:p")
 *   .attr("id", "7")
 *   .add(Xml.Element.leaf("p:total", "9.50"));
 * order.canonical(); // Ok('<p:order xmlns:p="urn:p" id="7"><p:total>9.50</p:total></p:order>')
 * ```
 */
export class Element {
  /** The name as written, `local` or `prefix:local`. */
  readonly name: string;
  /** Attributes as `[name, value]`, in source order, `xmlns` declarations included. */
  readonly attrs: [string, string][] = [];
  /** Elements and text, in document order. */
  readonly children: (Element | string)[] = [];
  /** The namespace URI. Set by {@link parse}, and `undefined` on elements you build. */
  readonly uri: string | undefined;

  constructor(name: string, uri?: string) {
    this.name = name;
    this.uri = uri;
  }

  /** An element with only text inside. */
  static leaf(name: string, text: string): Element {
    return new Element(name).addText(text);
  }

  /** The name without its prefix. */
  get local(): string {
    return this.name.slice(this.name.indexOf(":") + 1);
  }

  /** The prefix of the name, if it has one. */
  get prefix(): string | undefined {
    const colon = this.name.indexOf(":");
    return colon < 0 ? undefined : this.name.slice(0, colon);
  }

  /** A copy of the whole subtree. */
  clone(): Element {
    const copy = new Element(this.name, this.uri);
    for (const [name, value] of this.attrs) copy.attrs.push([name, value]);
    for (const child of this.children)
      copy.children.push(typeof child === "string" ? child : child.clone());
    return copy;
  }

  /** Set an attribute. Use `xmlns:prefix` to declare a namespace. */
  attr(name: string, value: string): this {
    const existing = this.attrs.find(([other]) => other === name);
    if (existing) existing[1] = value;
    else this.attrs.push([name, value]);
    return this;
  }

  /** Append elements. `undefined` is skipped, for optional ones. */
  add(...children: readonly (Element | undefined)[]): this {
    for (const child of children) if (child) this.children.push(child);
    return this;
  }

  /** Append text. It is escaped when written. */
  addText(text: string): this {
    this.children.push(text);
    return this;
  }

  /** Insert an element at a position among all children, text included. */
  insert(index: number, child: Element): this {
    this.children.splice(index, 0, child);
    return this;
  }

  /** The value of an attribute, by its name as written. */
  getAttr(name: string): string | undefined {
    return this.attrs.find(([other]) => other === name)?.[1];
  }

  /** The `[prefix, uri]` pairs this element declares itself. */
  namespaceDecls(): [string, string][] {
    return this.attrs
      .filter(([name]) => name.startsWith("xmlns:"))
      .map(([name, uri]) => [name.slice(6), uri]);
  }

  /** The child elements, without text. */
  elements(): Element[] {
    return this.children.filter((child) => typeof child !== "string");
  }

  /** The first child with this name, without prefix. */
  get(local: string): Element | undefined {
    return this.elements().find((child) => child.local === local);
  }

  /** Every child with this name, without prefix. */
  getAll(local: string): Element[] {
    return this.elements().filter((child) => child.local === local);
  }

  /** The first element with this name at any depth, without prefix. */
  find(local: string): Element | undefined {
    for (const child of this.elements()) {
      const found = child.local === local ? child : child.find(local);
      if (found) return found;
    }
    return undefined;
  }

  /** The text directly inside, not that of child elements. */
  text(): string {
    return this.children.filter((child) => typeof child === "string").join("");
  }

  /** {@link text} without surrounding whitespace. */
  value(): string {
    return this.text().trim();
  }

  /**
   * Write the element as Canonical XML 1.0, the form signatures are computed over: attributes sorted,
   * no declaration, and empty elements as `<a></a>`.
   *
   * @param inScope - `[prefix, uri]` pairs declared by ancestors, to write an element as it appears
   *   inside a document.
   * @returns `XmlError` for an invalid name or character, a default namespace or a prefixed attribute.
   */
  canonical(inScope: readonly (readonly [string, string])[] = []): Result<string, XmlError> {
    return Result.try(() => {
      const out: string[] = [];
      write(this, out, new Map(inScope), new Map());
      return out.join("");
    }, asXmlError);
  }
}

/** An `XmlError` as it is, and anything else as the cause of one, such as nesting deeper than the stack. */
export const asXmlError = (cause: unknown): XmlError =>
  XmlError.is(cause) ? cause : XmlError.make({ message: messageOf(cause), cause });

/** `inherited` is every namespace in scope, `rendered` those an ancestor already wrote. */
function write(element: Element, out: string[], inherited: Scope, rendered: Scope): void {
  checkName(QNAME, "element name", element.name);
  const declared = new Map(inherited);
  const attrs: [string, string][] = [];
  for (const [name, value] of element.attrs) {
    checkName(QNAME, "attribute name", name);
    if (name.startsWith("xmlns:")) declared.set(name.slice(6), value);
    else if (name === "xmlns" || name.includes(":"))
      throw XmlError.make({ message: `attribute ${name} is not supported` });
    else attrs.push([name, value]);
  }

  const renderedHere = new Map(rendered);
  out.push("<", element.name);
  for (const prefix of [...declared.keys()].sort(byCodeUnit)) {
    checkName(NCNAME, "namespace prefix", prefix);
    const uri = declared.get(prefix)!;
    if (rendered.get(prefix) === uri) continue;
    out.push(" xmlns:", prefix, '="', escapeAttribute(uri), '"');
    renderedHere.set(prefix, uri);
  }
  for (const [name, value] of attrs.sort(([a], [b]) => byCodeUnit(a, b))) {
    out.push(" ", name, '="', escapeAttribute(value), '"');
  }
  out.push(">");
  for (const child of element.children) {
    if (typeof child === "string") out.push(escapeText(child));
    else write(child, out, declared, renderedHere);
  }
  out.push("</", element.name, ">");
}

const byCodeUnit = (a: string, b: string) => (a < b ? -1 : a > b ? 1 : 0);

function checkName(pattern: RegExp, what: string, name: string): void {
  if (!pattern.test(name)) throw XmlError.make({ message: `invalid ${what} ${quote(name)}` });
}

function checkChars(text: string): string {
  const invalid = findInvalid(text);
  if (invalid) throw XmlError.make({ message: invalid.message });
  return text;
}

const TEXT_ESCAPES: Record<string, string> = {
  "&": "&amp;",
  "<": "&lt;",
  ">": "&gt;",
  "\r": "&#xD;",
};
const ATTRIBUTE_ESCAPES: Record<string, string> = {
  "&": "&amp;",
  "<": "&lt;",
  '"': "&quot;",
  "\t": "&#x9;",
  "\n": "&#xA;",
  "\r": "&#xD;",
};
const escapeText = (text: string) =>
  checkChars(text).replace(/[&<>\r]/g, (char) => TEXT_ESCAPES[char]!);
const escapeAttribute = (text: string) =>
  checkChars(text).replace(/[&<"\t\n\r]/g, (char) => ATTRIBUTE_ESCAPES[char]!);
