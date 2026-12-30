import { Result } from "../../result.ts";
import { findInvalid, isChar, NCNAME, QNAME, quote, XML_DECLARATION } from "./chars.ts";
import { Element, asXmlError, type Scope } from "./element.ts";
import { XmlError } from "./error.ts";

/** Limits on the input of {@link parse}, for text from an untrusted source. */
export interface ParseOptions {
  /** The longest accepted text, in UTF-16 code units. Default: 16,777,216. */
  readonly maxInput?: number;
  /** The deepest accepted element nesting. Default: 256. */
  readonly maxDepth?: number;
}

const XML_NS = "http://www.w3.org/XML/1998/namespace";
const XMLNS_NS = "http://www.w3.org/2000/xmlns/";
const ENTITIES: Record<string, string> = { lt: "<", gt: ">", amp: "&", quot: '"', apos: "'" };
const NAME_END = /[ \t\n/>=<"'&]/g;
const WHITESPACE = /[ \t\n]*/y;

/**
 * Parse a document into its root {@link Element}. `parse` is strict: malformed XML and undeclared prefixes give
 * an `XmlError` with the line and column. It rejects DTDs, so a document cannot define external or custom
 * entities. It removes comments and processing instructions, and turns CDATA sections into text.
 */
export const parse = (text: string, options?: ParseOptions): Result<Element, XmlError> =>
  Result.try(() => read(text, options), asXmlError);

function read(
  input: string,
  { maxInput = 16 * 1024 * 1024, maxDepth = 256 }: ParseOptions = {},
): Element {
  if (input.length > maxInput) throw XmlError.make({ message: "input too large" });
  // A leading byte order mark is not content, and every line ending is read as \n.
  const s = (input.charCodeAt(0) === 0xfeff ? input.slice(1) : input).replace(/\r\n?/g, "\n");
  let i = 0;

  const fail = (message: string, at = i): never => {
    const before = s.slice(0, at);
    throw XmlError.make({
      message,
      line: before.split("\n").length,
      column: at - before.lastIndexOf("\n"),
    });
  };
  const at = (prefix: string) => s.startsWith(prefix, i);
  const skipWhitespace = () => {
    WHITESPACE.lastIndex = i;
    WHITESPACE.test(s);
    i = WHITESPACE.lastIndex;
  };
  /** Move past `end` and return the text before `end`. */
  const until = (end: string, what: string): string => {
    const found = s.indexOf(end, i);
    if (found < 0) return fail(`unterminated ${what}`);
    const before = s.slice(i, found);
    i = found + end.length;
    return before;
  };
  const readName = (): string => {
    NAME_END.lastIndex = i;
    const name = s.slice(i, NAME_END.exec(s)?.index ?? s.length);
    if (!QNAME.test(name)) fail(`invalid name ${quote(name)}`);
    i += name.length;
    return name;
  };

  const readComment = () => {
    i += 4;
    const body = until("-->", "comment");
    if (body.includes("--") || body.endsWith("-")) fail("'--' is not allowed in a comment");
  };
  const readInstruction = () => {
    const start = i;
    i += 2;
    const target = /^[^ \t\n?]*/.exec(s.slice(i, i + 1024))![0];
    if (!NCNAME.test(target)) fail(`invalid processing instruction target ${quote(target)}`);
    if (target.toLowerCase() === "xml") fail("misplaced XML declaration", start);
    i += target.length;
    until("?>", "processing instruction");
  };

  /** Resolve character references and the five predefined entities. `start` is where `raw` begins. */
  const decode = (raw: string, start: number): string => {
    if (!raw.includes("&")) return raw;
    let out = "";
    let from = 0;
    for (let amp = raw.indexOf("&"); amp >= 0; amp = raw.indexOf("&", from)) {
      out += raw.slice(from, amp);
      const semicolon = raw.indexOf(";", amp);
      const next = raw.indexOf("&", amp + 1);
      if (semicolon < 0 || semicolon - amp > 32 || (next >= 0 && next < semicolon))
        fail("unterminated entity", start + amp);
      const entity = raw.slice(amp + 1, semicolon);
      from = semicolon + 1;
      if (Object.hasOwn(ENTITIES, entity)) {
        out += ENTITIES[entity];
        continue;
      }
      const code =
        /^#x[0-9a-f]+$/i.test(entity) && entity[1] === "x"
          ? Number.parseInt(entity.slice(2), 16)
          : /^#[0-9]+$/.test(entity)
            ? Number(entity.slice(1))
            : Number.NaN;
      if (!isChar(code)) fail(`unknown entity &${entity};`, start + amp);
      out += String.fromCodePoint(code);
    }
    return out + raw.slice(from);
  };

  const readAttributes = (name: string): { attrs: [string, string][]; closed: boolean } => {
    const attrs: [string, string][] = [];
    const seen = new Set<string>();
    for (;;) {
      const before = i;
      skipWhitespace();
      if (at("/>") || at(">")) {
        const closed = at("/>");
        i += closed ? 2 : 1;
        return { attrs, closed };
      }
      if (i >= s.length) fail(`<${name}> is not closed`);
      if (i === before) fail(`expected whitespace in <${name}>`);
      const attr = readName();
      skipWhitespace();
      if (!at("=")) fail(`attribute without a value in <${name}>`);
      i++;
      skipWhitespace();
      const mark = s[i]!;
      if (mark !== '"' && mark !== "'") fail(`unquoted attribute in <${name}>`);
      i++;
      const start = i;
      const raw = until(mark, "attribute value");
      if (raw.includes("<")) fail(`'<' in an attribute of <${name}>`);
      if (seen.has(attr)) fail(`duplicate attribute ${attr} in <${name}>`);
      seen.add(attr);
      // A literal tab or line break reads as a space. One written as a reference (&#xA;) is kept.
      attrs.push([attr, decode(raw.replace(/[\t\n]/g, " "), start)]);
    }
  };

  const invalid = findInvalid(s);
  if (invalid) fail(invalid.message, invalid.index);

  let root: Element | undefined;
  const open: { element: Element; scope: Scope }[] = [];
  const addText = (text: string) => {
    if (!text) return;
    const { children } = open.at(-1)!.element;
    const last = children.length - 1;
    if (typeof children[last] === "string") children[last] += text;
    else children.push(text);
  };

  if (/^<\?xml[ \n]/.test(s))
    i = XML_DECLARATION.exec(s)?.[0].length ?? fail("malformed XML declaration");

  for (;;) {
    const parent = open.at(-1);
    if (!parent) {
      skipWhitespace();
      if (i >= s.length) return root ?? fail("expected the root element");
      if (!at("<")) fail(root ? "content after the root element" : "expected the root element");
    } else if (i >= s.length) {
      fail(`<${parent.element.name}> is not closed`);
    } else if (!at("<")) {
      const next = s.indexOf("<", i);
      const start = i;
      i = next < 0 ? s.length : next;
      const raw = s.slice(start, i);
      const bad = raw.indexOf("]]>");
      const text = decode(bad < 0 ? raw : raw.slice(0, bad), start);
      if (bad >= 0) fail("']]>' is not allowed in text", start + bad);
      addText(text);
      continue;
    }

    if (at("<!--")) readComment();
    else if (at("<?")) readInstruction();
    else if (parent && at("<![CDATA[")) {
      i += 9;
      addText(until("]]>", "CDATA section"));
    } else if (at("<!")) {
      fail(at("<!DOCTYPE") ? "DTDs are not accepted" : "unexpected markup");
    } else if (!parent && root) {
      fail("content after the root element");
    } else if (at("</")) {
      if (!parent) fail("expected the root element");
      const start = i;
      i += 2;
      const name = readName();
      skipWhitespace();
      if (!at(">")) fail(`malformed </${name}>`);
      i++;
      const expected = open.pop()!.element.name;
      if (name !== expected) fail(`<${expected}> closed by </${name}>`, start);
    } else {
      if (open.length >= maxDepth) fail("nested too deeply");
      const start = i;
      i++;
      const name = readName();
      const { attrs, closed } = readAttributes(name);
      const { scope, uri } = resolve(
        parent?.scope ?? new Map([["xml", XML_NS]]),
        name,
        attrs,
        (message) => fail(message, start),
      );
      const element = new Element(name, uri);
      element.attrs.push(...attrs);
      if (parent) parent.element.children.push(element);
      else root = element;
      if (!closed) open.push({ element, scope });
    }
  }
}

/** The namespaces in scope inside a start tag, and the namespace URI of the element. */
function resolve(
  parent: Scope,
  name: string,
  attrs: readonly (readonly [string, string])[],
  fail: (message: string) => never,
): { scope: Scope; uri: string | undefined } {
  let scope = parent;
  const declarations = attrs.filter(([attr]) => attr === "xmlns" || attr.startsWith("xmlns:"));
  if (declarations.length > 0) {
    const changed = new Map(parent);
    for (const [attr, uri] of declarations) {
      const prefix = attr.slice(6);
      const reserved = uri === XML_NS || uri === XMLNS_NS;
      if (attr === "xmlns" && reserved) fail(`namespace ${uri} cannot be the default namespace`);
      if (prefix === "xmlns") fail("the xmlns prefix cannot be declared");
      if (prefix === "xml" ? uri !== XML_NS : reserved)
        fail(`invalid declaration of the ${prefix} prefix`);
      if (prefix && uri === "") fail(`namespace prefix ${prefix} cannot be undeclared`);
      changed.set(prefix, uri);
    }
    scope = changed;
  }

  const colon = name.indexOf(":");
  const prefix = name.slice(0, Math.max(colon, 0));
  if (prefix === "xmlns") fail(`element ${name} uses the reserved xmlns prefix`);
  if (prefix && !scope.has(prefix)) fail(`undeclared namespace prefix ${prefix} in <${name}>`);
  for (const [attr] of attrs) {
    const [attrPrefix, local] = attr.split(":");
    if (local === undefined || attrPrefix === "xmlns" || scope.has(attrPrefix!)) continue;
    fail(`undeclared namespace prefix ${attrPrefix} in attribute ${attr}`);
  }
  // The default namespace is declared under the empty prefix, and an empty URI removes it.
  return { scope, uri: scope.get(prefix) || undefined };
}
