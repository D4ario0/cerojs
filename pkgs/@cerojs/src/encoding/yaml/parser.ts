// YAML 1.2 parser, ported from Effect's `effect/encoding/Yaml` (MIT, https://github.com/Effect-TS/effect).

/*
 * The behavior is based on `yaml` 2.9.0.
 *
 * Copyright Eemeli Aro <eemeli@gmail.com>
 *
 * Permission to use, copy, modify, and/or distribute this software for any
 * purpose with or without fee is hereby granted, provided that the above
 * copyright notice and this permission notice appear in all copies.
 *
 * THE SOFTWARE IS PROVIDED "AS IS" AND THE AUTHOR DISCLAIMS ALL WARRANTIES
 * WITH REGARD TO THIS SOFTWARE INCLUDING ALL IMPLIED WARRANTIES OF
 * MERCHANTABILITY AND FITNESS. IN NO EVENT SHALL THE AUTHOR BE LIABLE FOR ANY
 * SPECIAL, DIRECT, INDIRECT, OR CONSEQUENTIAL DAMAGES OR ANY DAMAGES
 * WHATSOEVER RESULTING FROM LOSS OF USE, DATA OR PROFITS, WHETHER IN AN ACTION
 * OF CONTRACT, NEGLIGENCE OR OTHER TORTIOUS ACTION, ARISING OUT OF OR IN
 * CONNECTION WITH THE USE OR PERFORMANCE OF THIS SOFTWARE.
 */

import { Result } from "../../result.ts";
import { TaggedError } from "../../tagged-error.ts";

/** The text is not valid YAML, uses an unsupported YAML feature, or exceeds a limit of the parser. */
export class YamlError
  extends /* @__PURE__ */ TaggedError("YamlError")<{
    message: string;
    /** The line of the problem, counted from 1. */
    line: number;
  }> {}

const yamlError = (message: string, line: number) =>
  YamlError.make({ message: `Line ${line}: ${message}`, line });

export type YamlRecord = Record<string, unknown>;

type Line = {
  readonly raw: string;
  readonly text: string;
  readonly indent: number;
  readonly number: number;
  readonly tabIndent: boolean;
  // Whether the line holds a comment outside flow collections.
  readonly comment: boolean;
  // `mappingSeparator(text)`.
  readonly separator: number;
};

export const hasOwn = /* @__PURE__ */ (() => Object.prototype.hasOwnProperty)();

// Avoid inherited setters (including `__proto__`); new keys can use faster plain assignment.
const setProperty = (record: YamlRecord, key: string, value: unknown): void => {
  if (!(key in record)) {
    record[key] = value;
    return;
  }
  Object.defineProperty(record, key, {
    configurable: true,
    enumerable: true,
    writable: true,
    value,
  });
};

const isMapping = (value: unknown): value is YamlRecord =>
  typeof value === "object" && value !== null && !Array.isArray(value);

const maxMergedKeys = 100_000;

// The number of values in `value`, counting what aliases share every time it is reached.
const expandedSizes = new WeakMap<object, number>();
const expandedSize = (value: unknown): number => {
  if (typeof value !== "object" || value === null) return 1;
  let size = expandedSizes.get(value);
  if (size === undefined) {
    size = 1;
    for (const child of Array.isArray(value) ? value : Object.values(value))
      size += expandedSize(child);
    expandedSizes.set(value, size);
  }
  return size;
};

const maxAliasedValues = 100_000;

// Bound merge expansion per document: chains can grow quadratically in the input. Aliases share their
// value, so they cost nothing here, but a few lines of nested ones (the "billion laughs") would keep
// whatever walks the result, such as a schema, busy forever.
class MergeBudget {
  private remaining = maxMergedKeys;
  private aliased = maxAliasedValues;

  alias(value: unknown): unknown {
    this.aliased -= expandedSize(value);
    if (this.aliased < 0)
      throw new SyntaxError(
        `YAML aliases repeat more than ${maxAliasedValues} values in one document`,
      );
    return value;
  }

  spend(keys: number, fail: (message: string) => never): void {
    this.remaining -= keys;
    if (this.remaining < 0)
      fail(`YAML merge keys copy more than ${maxMergedKeys} keys in one document`);
  }
}

// Explicit keys take precedence over merged keys, and earlier merge sources over later ones.
class MappingBuilder {
  readonly output: YamlRecord = {};
  // Keys added by the merge key, which an explicit key may still override.
  private merged: Set<string> | undefined;
  private readonly budget: MergeBudget;

  constructor(budget: MergeBudget) {
    this.budget = budget;
  }

  set(key: string, value: unknown, fail: (message: string) => never): void {
    if (hasOwn.call(this.output, key) && !this.merged?.delete(key)) fail(`Duplicate key '${key}'`);
    setProperty(this.output, key, value);
  }

  merge(value: unknown, fail: (message: string) => never): void {
    if (this.merged !== undefined) fail("Duplicate key '<<'");
    this.merged = new Set();
    for (const source of Array.isArray(value) ? value : [value]) {
      if (!isMapping(source)) fail("Merge key values must be mappings");
      const keys = Object.keys(source);
      this.budget.spend(keys.length, fail);
      for (const key of keys) {
        if (hasOwn.call(this.output, key)) continue;
        setProperty(this.output, key, source[key]);
        this.merged.add(key);
      }
    }
  }
}

// YAML 1.2.2 §5.5: only spaces and tabs are white space. NBSP, U+2028 and other
// characters JavaScript treats as white space are content. `charCodeAt` past the
// end is `NaN`, which matches nothing.
const isWhiteCode = (code: number): boolean => code === 32 || code === 9;

// Line breaks also separate tokens inside flow collections.
const isSeparationCode = (code: number): boolean => code === 32 || code === 9 || code === 10;

// `,`, `[`, `]`, `{` and `}`.
const isFlowIndicatorCode = (code: number): boolean =>
  code === 44 || code === 91 || code === 93 || code === 123 || code === 125;

// Index scans rather than `/[ \t]+$/`, which backtracks quadratically on long runs.
const whiteEnd = (text: string, end = text.length): number => {
  while (end > 0 && isWhiteCode(text.charCodeAt(end - 1))) end--;
  return end;
};

const trimWhiteStart = (text: string): string => {
  let start = 0;
  while (start < text.length && isWhiteCode(text.charCodeAt(start))) start++;
  return start === 0 ? text : text.slice(start);
};

const trimWhiteEnd = (text: string): string => {
  const end = whiteEnd(text);
  return end === text.length ? text : text.slice(0, end);
};

const trimWhite = (text: string): string => {
  let start = 0;
  let end = text.length;
  while (start < end && isSeparationCode(text.charCodeAt(start))) start++;
  while (end > start && isSeparationCode(text.charCodeAt(end - 1))) end--;
  return start === 0 && end === text.length ? text : text.slice(start, end);
};

const isSeparationOnly = (text: string): boolean => {
  for (let index = 0; index < text.length; index++) {
    if (!isSeparationCode(text.charCodeAt(index))) return false;
  }
  return true;
};

const closingQuote = (input: string, quote: string, start: number): number => {
  const quoteCode = quote.charCodeAt(0);
  const double = quoteCode === 34;
  for (let index = start; index < input.length; index++) {
    const code = input.charCodeAt(index);
    if (double && code === 92) {
      index++;
    } else if (code === quoteCode) {
      if (!double && input.charCodeAt(index + 1) === quoteCode) index++;
      else return index;
    }
  }
  return -1;
};

// `depth` is the number of flow collections already open before `input`. When searching
// for `#`, `found` receives the first index the search for `:` would return, or -1.
// `tokenStart` is false when `input` continues a plain scalar, whose quotes are text.
// `afterJsonNode` preserves a closed quoted scalar or collection across line scans.
const findIndicator = (
  input: string,
  indicator: ":" | "#",
  depth = 0,
  found?: { separator: number },
  tokenStart = true,
  afterJsonNode = false,
): number => {
  const length = input.length;
  for (let index = 0; index < length; index++) {
    const code = input.charCodeAt(index);
    const jsonKeyEnd = afterJsonNode;
    if (!isWhiteCode(code)) afterJsonNode = false;
    if (tokenStart && (code === 39 || code === 34)) {
      index = closingQuote(input, code === 39 ? "'" : '"', index + 1);
      if (index === -1) return -1;
      tokenStart = false;
      afterJsonNode = true;
    } else if (tokenStart && (code === 38 || code === 42 || code === 33)) {
      // Anchor/alias names and tags may contain `:`; properties leave the next token open.
      while (index + 1 < length) {
        const next = input.charCodeAt(index + 1);
        if (isWhiteCode(next) || isFlowIndicatorCode(next)) break;
        index++;
      }
    } else if (code === 35 && (index === 0 || isWhiteCode(input.charCodeAt(index - 1)))) {
      return indicator === "#" ? index : -1;
    } else if (tokenStart && (code === 91 || code === 123)) {
      depth++;
    } else if (depth > 0 && (code === 93 || code === 125)) {
      depth--;
      tokenStart = false;
      afterJsonNode = true;
    } else if (depth > 0 && code === 44) {
      tokenStart = true;
    } else if (
      code === 58 &&
      (depth > 0 || index + 1 === length || isWhiteCode(input.charCodeAt(index + 1)))
    ) {
      // A plain colon (`a:'b`) keeps quotes literal; after a JSON-like node it separates
      // the value even without whitespace (YAML 1.2.2 §7.4.2).
      if (depth === 0) {
        if (indicator === ":") return index;
        if (found !== undefined && found.separator === -1) found.separator = index;
      }
      const next = input.charCodeAt(index + 1);
      tokenStart =
        depth === 0 ||
        jsonKeyEnd ||
        index + 1 === length ||
        isWhiteCode(next) ||
        isFlowIndicatorCode(next);
    } else if (tokenStart && code === 45 && isWhiteCode(input.charCodeAt(index + 1))) {
      continue;
    } else if (!isWhiteCode(code)) {
      tokenStart = false;
    }
  }
  return -1;
};

const mappingSeparator = (input: string): number => findIndicator(input, ":");

// YAML 1.2.2 §6.2: a space or a tab separates the `-` indicator from the entry.
const isSequenceEntry = (text: string): boolean =>
  text.charCodeAt(0) === 45 && (text.length === 1 || isWhiteCode(text.charCodeAt(1)));

// YAML 1.2.2 §9.1: document markers start at column zero and are followed by whitespace.
const isDocumentMarker = (line: Line): boolean =>
  line.indent === 0 &&
  (line.raw.length === 3 || isWhiteCode(line.raw.charCodeAt(3))) &&
  (line.raw.startsWith("---") || line.raw.startsWith("..."));

const isDocumentStart = (line: Line): boolean =>
  isDocumentMarker(line) && line.raw.startsWith("---");

const directiveIndicatorError = "Plain scalars cannot start with '%'";

const coreTags = /* @__PURE__ */ new Set([
  "!!str",
  "!!int",
  "!!float",
  "!!bool",
  "!!null",
  "!!seq",
  "!!map",
]);

// The tag token at the start of `text`, which must be a core tag.
const readTag = (text: string, fail: (message: string) => never): string => {
  // A verbatim tag (`!<...>`) may contain `,`, so it is read whole.
  const tag = /^!(?:<[^>]*>?|[^ \t\n,[\]{}]*)/.exec(text)![0];
  if (!coreTags.has(tag)) {
    fail(
      `Unsupported YAML tag '${tag}', only the core tags ${[...coreTags].join(", ")} are supported`,
    );
  }
  return tag;
};

// YAML 1.2.2 §10.3: the core schema's scalar spellings, matched against source text.
// Shared by tag resolution and by the printer, which quotes any string spelled this way.
const coreSchema = {
  null: /^(?:null|Null|NULL|~)$/,
  true: /^(?:true|True|TRUE)$/,
  false: /^(?:false|False|FALSE)$/,
  int: /^[-+]?[0-9]+$/,
  octal: /^0o[0-7]+$/,
  hex: /^0x[0-9a-fA-F]+$/,
  // The fraction is optional, so `1` is a float too.
  float: /^[-+]?(?:\.[0-9]+|[0-9]+(?:\.[0-9]*)?)(?:[eE][-+]?[0-9]+)?$/,
  infinity: /^[-+]?\.(?:inf|Inf|INF)$/,
  nan: /^\.(?:nan|NaN|NAN)$/,
};

const coreInt = (text: string): number | undefined => {
  if (coreSchema.int.test(text)) return Number(text);
  if (coreSchema.octal.test(text)) return Number.parseInt(text.slice(2), 8);
  if (coreSchema.hex.test(text)) return Number.parseInt(text.slice(2), 16);
  return undefined;
};

const coreFloat = (text: string): number | undefined => {
  if (coreSchema.float.test(text)) return Number(text);
  if (coreSchema.infinity.test(text))
    return text.startsWith("-") ? Number.NEGATIVE_INFINITY : Number.POSITIVE_INFINITY;
  if (coreSchema.nan.test(text)) return Number.NaN;
  return undefined;
};

// Skip schema regexes when the first character cannot start a non-string scalar.
export const mayBeCoreNonString = (code: number): boolean => {
  switch (code) {
    case 126: // ~
    case 110: // n
    case 78: // N
    case 116: // t
    case 84: // T
    case 102: // f
    case 70: // F
    case 43: // +
    case 45: // -
    case 46: // .
      return true;
    default:
      return code >= 48 && code <= 57;
  }
};

// YAML 1.2.2 §10.3.2: a plain scalar resolves to the first core type whose pattern matches,
// and is a string otherwise.
export const resolvePlain = (text: string): unknown => {
  if (text === "") return null;
  if (!mayBeCoreNonString(text.charCodeAt(0))) return text;
  if (coreSchema.null.test(text)) return null;
  if (coreSchema.true.test(text)) return true;
  if (coreSchema.false.test(text)) return false;
  return coreInt(text) ?? coreFloat(text) ?? text;
};

// Resolves a core scalar tag against the scalar's source text, so `!!str 0x10` stays
// `"0x10"` and `!!int "42"` becomes `42`.
const resolveScalarTag = (tag: string, text: string, fail: (message: string) => never): unknown => {
  switch (tag) {
    case "!!str":
      return text;
    case "!!null":
      if (text === "" || coreSchema.null.test(text)) return null;
      break;
    case "!!bool":
      if (coreSchema.true.test(text)) return true;
      if (coreSchema.false.test(text)) return false;
      break;
    case "!!int": {
      const value = coreInt(text);
      if (value !== undefined) return value;
      break;
    }
    case "!!float": {
      const value = coreFloat(text);
      if (value !== undefined) return value;
      break;
    }
  }
  return fail(`Scalar '${text}' does not match the YAML tag ${tag}`);
};

// Resolves a core tag against a parsed node. `plain` is the source text when the
// node is a plain scalar; quoted and block scalars are already strings, and an
// empty node is the empty string.
const resolveTag = (
  tag: string,
  value: unknown,
  plain: string | undefined,
  fail: (message: string) => never,
): unknown => {
  const collection = typeof value === "object" && value !== null;
  if (tag === "!!seq" || tag === "!!map") {
    if (!collection || Array.isArray(value) !== (tag === "!!seq"))
      fail(`Node does not match the YAML tag ${tag}`);
    return value;
  }
  if (collection) fail(`A collection does not match the YAML tag ${tag}`);
  return resolveScalarTag(tag, plain ?? (typeof value === "string" ? value : ""), fail);
};

const isExplicitKey = (text: string): boolean =>
  text.charCodeAt(0) === 63 && (text.length === 1 || isWhiteCode(text.charCodeAt(1)));

const explicitKeyError = "YAML explicit keys (`?`) are not supported";

// Bound combined block/flow nesting before excessive recursion.
export const maxDepth = 1000;

export const depthError = /* @__PURE__ */ (() =>
  `YAML collections exceed the maximum nesting depth of ${maxDepth}`)();

const keyPropertyError = "Mapping keys cannot carry an anchor, tag or alias";

// `&`, `!` and `*` start an anchor, a tag and an alias.
const isPropertyIndicatorCode = (code: number): boolean =>
  code === 38 || code === 33 || code === 42;

// Only the plain spelling merges, so a quoted `"<<"` stays an ordinary key.
const isMergeKey = (text: string): boolean => text === "<<";

const foldLineBreak = (blankLines: number): string =>
  blankLines === 0 ? " " : "\n".repeat(blankLines);

// Fold plain flow scalars line by line to avoid quadratic whitespace-regex backtracking.
const foldFlowLines = (input: string): string => {
  if (!input.includes("\n")) return input;
  const lines = input.split("\n");
  let output = trimWhiteEnd(lines[0]!);
  let blankLines = 0;
  for (let index = 1; index < lines.length; index++) {
    const last = index === lines.length - 1;
    const line = last ? trimWhiteStart(lines[index]!) : trimWhiteEnd(trimWhiteStart(lines[index]!));
    if (!last && line.length === 0) {
      blankLines++;
      continue;
    }
    output += foldLineBreak(blankLines) + line;
    blankLines = 0;
  }
  return output;
};

const endsWithEscape = (text: string, end = text.length): boolean => {
  let start = end;
  while (start > 0 && text[start - 1] === "\\") start--;
  return (end - start) % 2 === 1;
};

// Escaped trailing spaces are content, not folding whitespace.
const trimFoldedEnd = (line: string, quote: string): string => {
  const end = whiteEnd(line);
  if (end === line.length) return line;
  const escaped = quote === '"' && endsWithEscape(line, end);
  return line.slice(0, end + (escaped ? 1 : 0));
};

// Fold quoted flow scalars like block values, keeping the surrounding quotes.
const foldQuotedLines = (raw: string): string => {
  const lines = raw.split("\n");
  if (lines.length === 1) return raw;
  const quote = raw[0];
  let output = "";
  let line = lines[0];
  let index = 1;
  while (index < lines.length) {
    if (quote === '"' && endsWithEscape(line!)) {
      output += line!.slice(0, -1);
    } else {
      // The last line holds the closing quote, so it is never blank.
      let blankLines = 0;
      while (index < lines.length - 1 && trimWhiteStart(lines[index]!).length === 0) {
        blankLines++;
        index++;
      }
      output += trimFoldedEnd(line!, quote!) + foldLineBreak(blankLines);
    }
    line = trimWhiteStart(lines[index++]!);
  }
  return output + line;
};

const parseDoubleQuoted = (input: string): string => {
  if (!input.endsWith('"') || input.length < 2) {
    throw new SyntaxError("Unterminated double-quoted YAML string");
  }
  let output = "";
  for (let index = 1; index < input.length - 1; index++) {
    const character = input[index];
    if (character !== "\\") {
      output += character;
      continue;
    }
    const escape = input[++index];
    const escapes: Record<string, string> = {
      "0": "\0",
      a: "\x07",
      b: "\b",
      t: "\t",
      n: "\n",
      v: "\v",
      f: "\f",
      r: "\r",
      e: "\x1b",
      // YAML 1.2.2 §5.7: a backslash followed by a literal tab also escapes a tab.
      "\t": "\t",
      " ": " ",
      '"': '"',
      "/": "/",
      "\\": "\\",
      N: "\u0085",
      _: "\u00a0",
      L: "\u2028",
      P: "\u2029",
    };
    if (hasOwn.call(escapes, escape!)) {
      output += escapes[escape!];
      continue;
    }
    if (escape === "x" || escape === "u" || escape === "U") {
      const length = escape === "x" ? 2 : escape === "u" ? 4 : 8;
      const hex = input.slice(index + 1, index + 1 + length);
      if (!new RegExp(`^[0-9A-Fa-f]{${length}}$`).test(hex)) {
        throw new SyntaxError("Invalid unicode escape in YAML string");
      }
      output += String.fromCodePoint(Number.parseInt(hex, 16));
      index += length;
      continue;
    }
    throw new SyntaxError(`Invalid YAML escape '\\${escape}'`);
  }
  return output;
};

const parseScalar = (input: string): unknown => {
  const value = trimWhite(input);
  if (value.length === 0) return null;
  if (value.startsWith('"') && value.endsWith('"')) {
    return parseDoubleQuoted(value);
  }
  if (value.startsWith("'") && value.endsWith("'")) {
    return value.slice(1, -1).replace(/''/g, "'");
  }
  return resolvePlain(value);
};

const parseKey = (input: string): string => {
  const value = parseScalar(input);
  return value === null || value === undefined ? "" : String(value);
};

// Ends an anchor or alias name inside a flow collection.
const isFlowNameEnd = (code: number): boolean =>
  isSeparationCode(code) || isFlowIndicatorCode(code);

// Ends an alias inside a flow collection. A tag must be followed by one of these too.
const isFlowAliasEnd = (code: number): boolean =>
  isSeparationCode(code) || code === 44 || code === 93 || code === 125;

// Ends a plain scalar inside a flow collection: `,`, `]` or `}`.
const isFlowPlainEnd = (code: number): boolean => code === 44 || code === 93 || code === 125;

// Ends a verbatim tag: `>`.
const isVerbatimTagEnd = (code: number): boolean => code === 62;

const flowDashError =
  "A flow plain scalar cannot start with '-' followed by white space or a flow indicator";

class FlowParser {
  // Prefix continuation lines with "\n" to preserve offsets without growing a joined string,
  // whose repeated appends and indexing would be quadratic.
  private line: string;
  // Length of the lines before `line`, for error offsets.
  private offset = 0;
  private readonly anchors: Map<string, unknown>;
  private readonly merges: MergeBudget;
  // Returns the next line of the collection, without its indentation or comment removal.
  // `quoted` asks for a continuation of an open quoted scalar.
  private readonly nextLine: (quoted: boolean) => string | undefined;
  // Whether a comment ended `line`. YAML 1.2.2 §6.6: a plain scalar cannot continue after one.
  private comment: boolean;
  // Preserve a closed JSON-like node across comment scans: its `:` needs no following space
  // (YAML 1.2.2 §7.4.2). Delimiters and non-JSON tokens reset this state.
  private afterJsonNode = false;
  // Block collections already open around this flow collection.
  private readonly blockDepth: number;
  private index = 0;
  private depth = 0;
  // Source text of the last plain scalar, which a scalar tag resolves against.
  private plainText: string | undefined;

  constructor(
    input: string,
    anchors: Map<string, unknown>,
    merges: MergeBudget,
    nextLine: (quoted: boolean) => string | undefined,
    blockDepth: number,
    comment: boolean,
  ) {
    this.line = input;
    this.anchors = anchors;
    this.merges = merges;
    this.nextLine = nextLine;
    this.blockDepth = blockDepth;
    this.comment = comment;
  }

  parse(): unknown {
    const value = this.parseValue();
    this.skipWhitespace();
    if (this.index !== this.line.length) {
      this.fail("Unexpected flow collection content");
    }
    return value;
  }

  private parseValue(): unknown {
    this.skipWhitespace();
    const character = this.peek();
    if (character === "[" || character === "{") {
      if (this.blockDepth + ++this.depth > maxDepth) this.fail(depthError);
      const collection = character === "[" ? this.parseSequence() : this.parseMapping();
      this.depth--;
      this.afterJsonNode = true;
      return collection;
    }
    if (character === '"' || character === "'") return parseScalar(this.readQuoted(character));
    if (character === "*") {
      this.index++;
      const name = this.readUntil(isFlowAliasEnd);
      if (!this.anchors.has(name)) this.fail(`Unknown alias '*${name}'`);
      return this.merges.alias(this.anchors.get(name));
    }
    if (character === "&") {
      this.index++;
      const name = this.readUntil(isFlowNameEnd);
      const next = this.peek();
      if (name === "" || next === "[" || next === "{") this.fail("Invalid anchor");
      this.skipWhitespace();
      if (this.peek() === "&") this.fail("Multiple anchors on one node");
      if (this.peek() === "*") this.fail("An alias cannot have an anchor");
      const value = this.peek() === "!" ? this.parseTaggedValue(true) : this.parseValue();
      this.anchors.set(name, value);
      return value;
    }
    if (character === "!") return this.parseTaggedValue(false);
    const text = this.readPlain(isFlowPlainEnd);
    this.plainText = text;
    return parseScalar(text);
  }

  // A tag, optionally followed by an anchor, then the node it applies to.
  // `anchored` is true when an anchor before the tag belongs to the same node.
  private parseTaggedValue(anchored: boolean): unknown {
    const fail = (message: string) => this.fail(message);
    const tag = this.readFlowTag(fail);
    this.skipWhitespace();
    let anchor: string | undefined;
    if (this.peek() === "&") {
      if (anchored) this.fail("Multiple anchors on one node");
      this.index++;
      anchor = this.readUntil(isFlowNameEnd);
      if (anchor === "") this.fail("Invalid anchor");
      this.skipWhitespace();
    }
    if (this.peek() === "&") this.fail("Multiple anchors on one node");
    if (this.peek() === "!") this.fail("Multiple tags on one node");
    if (this.peek() === "*") this.fail("An alias cannot have a tag");
    this.plainText = undefined;
    const node = this.parseValue();
    const value = resolveTag(tag, node, this.plainText, fail);
    if (anchor !== undefined) this.anchors.set(anchor, value);
    return value;
  }

  // Reads a plain scalar up to `stop`, rejecting directive, tag, explicit key and
  // block sequence indicators.
  private readPlain(stop: (code: number) => boolean): string {
    // YAML 1.2.2 §7.3.3: `-` starts a plain scalar only before a non-space character other
    // than a flow indicator. Checked in the source, since folding and trimming hide a
    // following space or line break; the end of the line is a line break.
    if (this.peek() === "-") {
      const next = this.line.charCodeAt(this.index + 1);
      if (this.index + 1 >= this.line.length || isWhiteCode(next) || isFlowIndicatorCode(next))
        this.fail(flowDashError);
    }
    const raw = this.readUntil(stop, true);
    const text = trimWhite(foldFlowLines(raw));
    if (text.startsWith("%")) this.fail(directiveIndicatorError);
    // YAML 1.2.2 §7.3.3: `?` directly before a `:` starts a plain scalar. Checked in the source,
    // since the separating `:` is not part of the text.
    if (isExplicitKey(text) && !(raw === "?" && this.peek() === ":")) this.fail(explicitKeyError);
    // YAML 1.2.2 §7.3.3 (ns-plain-safe-in): a plain scalar in a flow collection cannot contain a
    // flow indicator. `,`, `]` and `}` end it, and `[` or `{` inside it fails.
    if (/[[{]/.test(text)) {
      throw new SyntaxError(`A flow plain scalar cannot contain '[' or '{'`);
    }
    return text;
  }

  private parseSequence(): Array<unknown> {
    this.expect("[");
    const output: Array<unknown> = [];
    this.skipWhitespace();
    if (this.peek() === "]") {
      this.index++;
      return output;
    }
    while (true) {
      // Unlike Effect's parser, which reads the gap in `[a, , b]` as null.
      if (this.peek() === ",") this.fail("Expected a value before ','");
      output.push(this.parseSequenceEntry());
      this.skipWhitespace();
      if (this.peek() === "]") {
        this.index++;
        return output;
      }
      this.expect(",");
      this.skipWhitespace();
      if (this.peek() === "]") {
        this.index++;
        return output;
      }
    }
  }

  // YAML 1.2.2 §7.4.1: a sequence entry followed by `:` is a single `key: value` pair, read as a
  // one-entry mapping. Like any implicit key, its key is on one line.
  private parseSequenceEntry(): unknown {
    const start = this.index;
    const offset = this.offset;
    const collection = this.peek() === "[" || this.peek() === "{";
    const value = this.parseValue();
    this.skipWhitespace();
    if (this.peek() !== ":") return value;
    if (collection) this.fail("A flow collection cannot be a mapping key");
    if (this.offset !== offset) this.fail("A flow sequence pair must start on the line of its key");
    // Read again as a key, which converts differently from a value and rejects properties.
    this.index = start;
    if (this.blockDepth + ++this.depth > maxDepth) this.fail(depthError);
    const mapping = new MappingBuilder(this.merges);
    this.parseMappingEntry(mapping);
    this.depth--;
    return mapping.output;
  }

  private parseMapping(): YamlRecord {
    this.expect("{");
    const mapping = new MappingBuilder(this.merges);
    this.skipWhitespace();
    if (this.peek() === "}") {
      this.index++;
      return mapping.output;
    }
    while (true) {
      this.skipWhitespace();
      this.parseMappingEntry(mapping);
      this.skipWhitespace();
      if (this.peek() === "}") {
        this.index++;
        return mapping.output;
      }
      this.expect(",");
      this.skipWhitespace();
      if (this.peek() === "}") {
        this.index++;
        return mapping.output;
      }
    }
  }

  // YAML 1.2.2 §7.4: a key followed by `,` or the end of the collection has an empty value.
  private parseMappingEntry(mapping: MappingBuilder): void {
    const fail = (message: string) => this.fail(message);
    const text = this.parseKey();
    this.skipWhitespace();
    let value: unknown = null;
    if (!isFlowPlainEnd(this.peek().charCodeAt(0))) {
      this.expect(":");
      value = this.parseValue();
    }
    if (isMergeKey(text)) mapping.merge(value, fail);
    else mapping.set(parseKey(text), value, fail);
  }

  // Return source text for the same key conversion used in block mappings.
  private parseKey(): string {
    this.skipWhitespace();
    const character = this.peek();
    if (isPropertyIndicatorCode(character.charCodeAt(0))) this.fail(keyPropertyError);
    if (character === '"' || character === "'") return this.readQuoted(character);
    const text = this.readPlain(isFlowPlainEnd);
    // A comment or line break may separate the key from its `:`.
    this.skipWhitespace();
    if (this.peek() !== ":") {
      if (text === "") this.expect(":");
      // Reject `{a:1}` rather than choose between a YAML valueless key and a JSON-like pair.
      if (text.includes(":")) {
        this.fail(
          `Flow mapping key '${text}' has no value, add a space after ':' or quote the key`,
        );
      }
    }
    return text;
  }

  // Read a quoted scalar one line at a time to keep scanning linear.
  private readQuoted(quote: string): string {
    const pieces: Array<string> = [];
    let start = this.index;
    let from = start + 1;
    while (true) {
      const end = closingQuote(this.line, quote, from);
      if (end !== -1) {
        this.index = end + 1;
        pieces.push(this.line.slice(start, this.index));
        this.afterJsonNode = true;
        if (pieces.length > 1) {
          // The rest of the closing line was read raw, so remove its comment now.
          const rest = this.line.slice(this.index);
          if (!rest.startsWith("#"))
            this.line = this.line.slice(0, this.index) + this.stripComment(rest, false);
        }
        return foldQuotedLines(pieces.join(""));
      }
      pieces.push(this.line.slice(start));
      // An escape at the end of the line consumes the next line's "\n".
      const skipped = quote === '"' && endsWithEscape(this.line) ? 1 : 0;
      if (!this.nextChunk("quoted")) throw new SyntaxError(`Unterminated quoted scalar`);
      start = 0;
      from = skipped;
    }
  }

  // YAML 1.2.2 §7.5: a tag is separated from its content, which may be empty before a
  // flow indicator or at the end of the line.
  private readFlowTag(fail: (message: string) => never): string {
    const tag = readTag(this.readTagToken(), fail);
    if (this.index < this.line.length && !isFlowAliasEnd(this.line.charCodeAt(this.index))) {
      this.fail(`Expected white space after the YAML tag ${tag}`);
    }
    return tag;
  }

  // A verbatim tag (`!<...>`) may contain `,`, so it is read up to its `>`.
  private readTagToken(): string {
    if (this.line[this.index + 1] !== "<") return this.readUntil(isFlowNameEnd);
    const token = this.readUntil(isVerbatimTagEnd);
    if (this.peek() !== ">") return token;
    this.index++;
    return `${token}>`;
  }

  // `plain` reads a plain scalar, which also stops at a `:` that separates a key from its
  // value and at the end of a line a comment ended.
  private readUntil(stop: (code: number) => boolean, plain = false): string {
    this.afterJsonNode = false;
    // Only text spanning lines needs pieces; most tokens are one slice of one line.
    let pieces: Array<string> | undefined;
    let start = this.index;
    while (true) {
      if (this.index === this.line.length) {
        const piece = this.line.slice(start);
        if (
          this.depth === 0 ||
          (plain && this.comment) ||
          !this.nextChunk(plain ? "plain" : "token")
        ) {
          return pieces === undefined ? piece : pieces.join("") + piece;
        }
        (pieces ??= []).push(piece);
        start = 0;
      }
      const code = this.line.charCodeAt(this.index);
      if (stop(code) || (plain && code === 58 && this.isValueSeparator())) break;
      this.index++;
    }
    const piece = this.line.slice(start, this.index);
    return pieces === undefined ? piece : pieces.join("") + piece;
  }

  // YAML 1.2.2 §7.3.3: in flow context, a `:` followed by white space, a line break or a flow
  // indicator separates a key from its value. Any other `:` is part of a plain scalar.
  private isValueSeparator(): boolean {
    const next = this.line.charCodeAt(this.index + 1);
    return this.index + 1 >= this.line.length || isWhiteCode(next) || isFlowIndicatorCode(next);
  }

  // Preserve "\n" on continuation lines. Inside quotes, `#` is content; inside plain scalars,
  // quotes are content. Token mode permits new quoted scalars.
  private nextChunk(mode: "quoted" | "plain" | "token"): boolean {
    const next = this.nextLine(mode === "quoted");
    if (next === undefined) return false;
    this.offset += this.line.length;
    this.comment = false;
    this.line = `\n${mode === "quoted" ? next : this.stripComment(next, mode === "plain")}`;
    this.index = 0;
    return true;
  }

  // Scan comments with the parser's collection and token context, preserving quoted hashes.
  private stripComment(text: string, plain: boolean): string {
    const index = findIndicator(
      text,
      "#",
      this.depth,
      undefined,
      !plain,
      !plain && this.afterJsonNode,
    );
    if (index === -1) return text;
    this.comment = true;
    return trimWhiteEnd(text.slice(0, index));
  }

  private skipWhitespace(): void {
    while (true) {
      // As `peek`: inside a collection, the end of the line continues on the next line.
      if (this.index === this.line.length && (this.depth === 0 || !this.nextChunk("token"))) return;
      if (!isSeparationCode(this.line.charCodeAt(this.index))) return;
      this.index++;
    }
  }

  private expect(character: string): void {
    if (this.peek() !== character) this.fail(`Expected '${character}'`);
    this.index++;
    this.afterJsonNode = false;
  }

  private peek(): string {
    // Inside a collection, the end of the line continues on the next line.
    if (this.index === this.line.length && this.depth > 0) this.nextChunk("token");
    return this.line[this.index] ?? "";
  }

  private fail(message: string): never {
    throw new SyntaxError(message);
  }
}

const makeLine = (raw: string, number: number): Line => {
  let indentation = 0;
  while (raw.charCodeAt(indentation) === 32) indentation++;
  // Scan `raw` once, including indentation, so comment and separator indices share an origin.
  const found = { separator: -1 };
  const comment = findIndicator(raw, "#", 0, found);
  return {
    raw,
    text:
      comment === -1
        ? raw.slice(indentation)
        : raw.slice(indentation, Math.max(indentation, whiteEnd(raw, comment))),
    indent: indentation,
    number,
    // Rejected where the line is read as structure; block scalar content may hold tabs.
    tabIndent: raw.charCodeAt(indentation) === 9,
    comment: comment !== -1,
    separator: found.separator === -1 ? -1 : found.separator - indentation,
  };
};

// Removes the comment from a marker or directive line, keeping characters before
// it that are not YAML separation so they can be rejected.
const boundaryContent = (raw: string): string => {
  const index = findIndicator(raw, "#");
  return trimWhiteEnd(index === -1 ? raw : raw.slice(0, index));
};

// Splits the node properties, an anchor and a tag in either order, from the start of `text`.
const nodeProperties = (
  text: string,
  fail: (message: string) => never,
): {
  readonly anchor: string | undefined;
  readonly tag: string | undefined;
  readonly rest: string;
} => {
  // Neither an anchor nor a tag, the common case: the checks below would all fail.
  const first = text.charCodeAt(0);
  if (first !== 38 && first !== 33) return { anchor: undefined, tag: undefined, rest: text };
  let anchor: string | undefined;
  let tag: string | undefined;
  let rest = text;
  while (true) {
    // `s`: U+2028 and U+2029 are content, not line breaks.
    const property = anchor === undefined ? /^&([^ \t,[\]{}]+)(?:[ \t]+|$)/s.exec(rest) : null;
    if (property !== null) {
      anchor = property[1];
      rest = rest.slice(property[0].length);
    } else if (tag === undefined && rest.startsWith("!")) {
      tag = readTag(rest, fail);
      rest = rest.slice(tag.length);
      if (rest.length > 0 && !isWhiteCode(rest.charCodeAt(0)))
        fail(`Expected white space after the YAML tag ${tag}`);
      rest = trimWhiteStart(rest);
    } else {
      // A node has at most one anchor and one tag.
      if (tag !== undefined && rest.startsWith("!")) fail("Multiple tags on one node");
      if (anchor !== undefined && /^&[^ \t,[\]{}]/.test(rest)) fail("Multiple anchors on one node");
      // YAML 1.2.2 §§5.3 and 6.9.2: `&` cannot start a plain scalar, so it must start a named anchor.
      if (rest.startsWith("&")) fail("Invalid anchor");
      return { anchor, tag, rest };
    }
  }
};

const throwSyntaxError = (message: string): never => {
  throw new SyntaxError(message);
};

class YamlParser {
  private readonly lines: Array<Line>;
  private index = 0;
  // Lines from this index on belong to the next document, so document content
  // never reads past a document marker.
  private documentEnd: number;
  // Anchors and the merge budget are scoped to one document.
  private anchors = new Map<string, unknown>();
  private merges = new MergeBudget();
  // Block collections currently open.
  private depth = 0;
  // Source text of the last plain scalar, which a scalar tag resolves against.
  private plainText: string | undefined;

  constructor(lines: Array<Line>) {
    this.lines = lines;
    this.documentEnd = lines.length;
  }

  /** The number of the line that the parser is reading. */
  get lineNumber(): number {
    return this.lines[Math.max(0, Math.min(this.index, this.lines.length) - 1)]?.number ?? 1;
  }

  private lineAt(index: number): Line | undefined {
    return index < this.documentEnd ? this.lines[index] : undefined;
  }

  // YAML 1.2.2 §9.2. `limit` stops with an error before a document past it starts.
  parseStream(limit = Number.POSITIVE_INFINITY): Array<unknown> {
    const documents: Array<unknown> = [];
    // True at the start of the stream and after a document end marker, where directives and bare documents may start.
    let prefix = true;
    while (true) {
      this.skipIgnored();
      const line = this.lines[this.index];
      if (line === undefined) return documents;
      // YAML 1.2.2 §9.1.1: a byte order mark may start any document prefix.
      if (prefix && line.raw.startsWith("\uFEFF")) {
        this.lines[this.index] = makeLine(line.raw.slice(1), line.number);
        continue;
      }
      if (isDocumentMarker(line) && !isDocumentStart(line)) {
        if (boundaryContent(line.raw) !== "...")
          this.fail(line, "Unexpected content after document end marker");
        this.index++;
        prefix = true;
        continue;
      }
      if (!prefix && !isDocumentStart(line)) this.fail(line, "Unexpected content");
      if (documents.length >= limit) {
        this.fail(line, "Expected a single YAML document, use Yaml.parseAll for several");
      }
      if (prefix && line.indent === 0 && line.text.startsWith("%")) this.parseDirectives();
      this.anchors = new Map();
      this.merges = new MergeBudget();
      documents.push(this.parseDocument());
      prefix = false;
    }
  }

  // YAML 1.2.2 §6.8: only `%YAML 1.2` is supported, and directives must be followed by `---`.
  private parseDirectives(): void {
    let version = false;
    while (true) {
      this.skipIgnored();
      const line = this.lines[this.index];
      if (line === undefined || line.indent !== 0 || !line.text.startsWith("%")) break;
      const [name, ...parameters] = boundaryContent(line.raw.slice(1)).split(/[ \t]+/);
      if (name === "YAML") {
        if (version) this.fail(line, "Duplicate %YAML directive");
        if (parameters.length !== 1 || parameters[0] !== "1.2") {
          this.fail(
            line,
            `Unsupported YAML version '${parameters.join(" ")}', only 1.2 is supported`,
          );
        }
        version = true;
      } else {
        this.fail(line, `Unsupported YAML directive '%${name}'`);
      }
      this.index++;
    }
    const next = this.lines[this.index];
    if (next === undefined || !isDocumentStart(next)) {
      this.fail((next ?? this.lines[this.index - 1])!, "Expected '---' after YAML directives");
    }
  }

  private parseDocument(): unknown {
    const start = this.lines[this.index];
    if (isDocumentStart(start!)) this.index++;
    // Scanning forward from the current line keeps a stream of many documents linear.
    let end = this.index;
    while (end < this.lines.length && !isDocumentMarker(this.lines[end]!)) end++;
    this.documentEnd = end;
    const value = this.parseDocumentContent(start!);
    this.documentEnd = this.lines.length;
    return value;
  }

  private parseDocumentContent(start: Line): unknown {
    if (isDocumentStart(start)) {
      // Strip the comment after the marker, so quotes and flow openers are read as token starts.
      const rest = start.raw.slice(3).replace(/^[ \t]+/, "");
      const comment = findIndicator(rest, "#");
      const content = comment === -1 ? rest : trimWhiteEnd(rest.slice(0, comment));
      if (content.length > 0) {
        // Plain and flow scalars end at a comment flagged on their line. The marker hid
        // quotes from the scan that set the flag, so take it from this scan of the content.
        this.lines[this.index - 1] = { ...start, comment: comment !== -1 };
        // Block collections start on the line after the marker.
        if (isSequenceEntry(content) || mappingSeparator(content) !== -1) {
          this.fail(start, "Block collections cannot start on the document start line");
        }
        return this.parseNodeValue(content, -1);
      }
    }
    this.skipIgnored();
    const line = this.lineAt(this.index);
    if (line === undefined) return null;
    return this.parseNode(line.indent);
  }

  // `allowIndentless` is set for a mapping value, whose block sequence may sit at the mapping's
  // indentation (YAML 1.2.2 §8.2.1), also after node properties on their own lines.
  private parseNode(indent: number, parentIndent = indent - 1, allowIndentless = false): unknown {
    this.skipIgnored();
    const line = this.lineAt(this.index);
    if (line === undefined) return null;
    if (line.indent !== indent) this.fail(line, `Expected indentation of ${indent} spaces`);
    if (isExplicitKey(line.text)) this.fail(line, explicitKeyError);
    if (isSequenceEntry(line.text)) return this.parseSequence(indent);
    if (line.separator !== -1) return this.parseMapping(indent);
    this.index++;
    return this.parseNodeValue(line.text, parentIndent, allowIndentless);
  }

  // `first` is the entry on a sequence item's line, parsed once the mapping counts toward the depth.
  private parseMapping(
    indent: number,
    first?: { readonly text: string; readonly separator: number; readonly line: Line },
  ): YamlRecord {
    this.enterCollection();
    const mapping = new MappingBuilder(this.merges);
    if (first !== undefined)
      this.parseMappingEntry(mapping, first.text, first.separator, indent, first.line);
    while (true) {
      this.skipIgnored();
      const line = this.lineAt(this.index);
      if (line === undefined || line.indent < indent) break;
      if (line.indent > indent) this.fail(line, `Unexpected indentation of ${line.indent} spaces`);
      if (isExplicitKey(line.text)) this.fail(line, explicitKeyError);
      const separator = line.separator;
      if (separator === -1) break;
      this.index++;
      this.parseMappingEntry(mapping, line.text, separator, indent, line);
    }
    this.depth--;
    return mapping.output;
  }

  private parseMappingEntry(
    mapping: MappingBuilder,
    text: string,
    separator: number,
    indent: number,
    line: Line,
  ): void {
    const fail = (message: string) => this.fail(line, message);
    const key = this.parseBlockKey(text.slice(0, separator), fail);
    const rawValue = trimWhiteStart(text.slice(separator + 1));
    // Bypass scalar parsing for empty values to reduce per-level stack use.
    const value =
      rawValue.length === 0
        ? this.parseBlockValue(indent, true)
        : this.parseNodeValue(rawValue, indent, true);
    if (isMergeKey(key)) mapping.merge(value, fail);
    else mapping.set(parseKey(key), value, fail);
  }

  // The key's source text, from `raw` before the `:` separator.
  private parseBlockKey(raw: string, fail: (message: string) => never): string {
    const text = trimWhite(raw);
    if (isPropertyIndicatorCode(text.charCodeAt(0))) fail(keyPropertyError);
    if (text.startsWith("%")) fail(directiveIndicatorError);
    // YAML 1.2.2 §7.3.3: `?` directly before the `:` separator starts a plain key. `raw` ends at
    // the separator, so it ends with `?` only then.
    if (isExplicitKey(text) && !(text === "?" && raw.endsWith("?"))) fail(explicitKeyError);
    // YAML 1.2.2 §7.3: a quoted key ends at its closing quote, and only white space may follow it.
    const quote = text[0];
    if ((quote === '"' || quote === "'") && closingQuote(text, quote, 1) !== text.length - 1) {
      fail("Unexpected content after quoted YAML key");
    }
    return text;
  }

  // `first` is the entry of a compact nested sequence (`- - item`), which starts on its parent entry's line.
  private parseSequence(
    indent: number,
    first?: { readonly text: string; readonly separator: number; readonly line: Line },
  ): Array<unknown> {
    this.enterCollection();
    const output: Array<unknown> = [];
    if (first !== undefined)
      output.push(this.parseSequenceEntry(first.text, first.separator, indent, first.line));
    while (true) {
      this.skipIgnored();
      const line = this.lineAt(this.index);
      if (line === undefined || line.indent < indent) break;
      if (line.indent > indent) this.fail(line, `Unexpected indentation of ${line.indent} spaces`);
      if (!isSequenceEntry(line.text)) break;
      this.index++;
      output.push(this.parseSequenceEntry(line.text, line.separator, indent, line));
    }
    this.depth--;
    return output;
  }

  // `entry` starts with the `-` indicator, which sits at column `indent` of `line`, and
  // `separator` is `mappingSeparator(entry)`.
  private parseSequenceEntry(
    entry: string,
    separator: number,
    indent: number,
    line: Line,
  ): unknown {
    const item = trimWhiteStart(entry.slice(1));
    if (isExplicitKey(item)) this.fail(line, explicitKeyError);
    // A compact nested sequence or mapping is indented to its first character,
    // which may sit more than one space after the dash.
    const offset = entry.length - item.length;
    // Removing the dash and separation shifts the separator without changing its meaning.
    const itemSeparator = separator === -1 ? -1 : separator - offset;
    const nested = isSequenceEntry(item);
    if (!nested && itemSeparator === -1) {
      return item.length === 0
        ? this.parseBlockValue(indent, false)
        : this.parseNodeValue(item, indent);
    }
    if (entry.slice(1, offset).includes("\t"))
      this.fail(line, "Tabs cannot be used for YAML indentation");
    return nested
      ? this.parseSequence(indent + offset, { text: item, separator: itemSeparator, line })
      : this.parseMapping(indent + offset, { text: item, separator: itemSeparator, line });
  }

  private enterCollection(): void {
    if (++this.depth > maxDepth) throw new SyntaxError(depthError);
  }

  // `outer` holds properties from a previous line that belong to this node.
  private parseNodeValue(
    rawValue: string,
    parentIndent: number,
    allowIndentless = false,
    outer?: { readonly anchor: string | undefined; readonly tag: string | undefined },
  ): unknown {
    const fail = throwSyntaxError;
    const own = nodeProperties(rawValue, fail);
    if (outer?.anchor !== undefined && own.anchor !== undefined)
      fail("Multiple anchors on one node");
    if (outer?.tag !== undefined && own.tag !== undefined) fail("Multiple tags on one node");
    const anchor = outer?.anchor ?? own.anchor;
    const tag = outer?.tag ?? own.tag;
    const rest = own.rest;
    if (anchor === undefined && tag === undefined)
      return this.parseValue(rest, parentIndent, allowIndentless);
    // YAML 1.2.2 §7.1: an alias has no properties.
    if (rest.startsWith("*"))
      fail(tag === undefined ? "An alias cannot have an anchor" : "An alias cannot have a tag");
    const empty = isSeparationOnly(rest);
    if (empty) {
      // YAML 1.2.2 §6.9: properties and scalar content may continue on later lines.
      const next = this.scalarContinuation(parentIndent);
      if (next !== undefined) {
        this.index++;
        return this.parseNodeValue(next.text, parentIndent, allowIndentless, { anchor, tag });
      }
    }
    if (tag !== undefined) this.plainText = undefined;
    const node = empty
      ? this.parseBlockValue(parentIndent, allowIndentless)
      : this.parseValue(rest, parentIndent, allowIndentless);
    const value = tag === undefined ? node : resolveTag(tag, node, this.plainText, fail);
    // Recorded once the whole node, with its tag, is resolved.
    if (anchor !== undefined) this.anchors.set(anchor, value);
    return value;
  }

  // The next line, when it continues a node as a scalar rather than starting a collection.
  private scalarContinuation(parentIndent: number): Line | undefined {
    this.skipIgnored();
    const next = this.lineAt(this.index);
    if (next === undefined || next.indent <= parentIndent) return undefined;
    if (isExplicitKey(next.text) || isSequenceEntry(next.text) || next.separator !== -1)
      return undefined;
    return next;
  }

  private parseValue(value: string, parentIndent: number, allowIndentless: boolean): unknown {
    const text = trimWhiteEnd(value);
    if (text.length === 0) return this.parseBlockValue(parentIndent, allowIndentless);
    if (text.startsWith("!")) throw new SyntaxError("Multiple tags on one node");
    if (isExplicitKey(text)) throw new SyntaxError(explicitKeyError);
    // YAML 1.2.2 §8.2.1: a block sequence never starts after a key or an anchor on the same line.
    if (isSequenceEntry(text)) {
      throw new SyntaxError(
        "A block sequence cannot start on the same line as a mapping key or anchor",
      );
    }
    const first = text.charCodeAt(0);
    if ((first === 124 || first === 62) && /^[|>](?:[1-9]?[+-]?|[+-]?[1-9]?)$/.test(text)) {
      return this.parseBlockScalar(text, parentIndent);
    }
    if (value.startsWith('"') || value.startsWith("'"))
      return this.parseQuotedValue(value, parentIndent);
    if (text.startsWith("*")) {
      const name = trimWhite(text.slice(1));
      if (!this.anchors.has(name)) throw new SyntaxError(`Unknown alias '*${name}'`);
      return this.merges.alias(this.anchors.get(name));
    }
    // The untrimmed value keeps an escaped trailing space before a quoted line break.
    if (text.startsWith("[") || text.startsWith("{"))
      return this.parseFlowValue(value, parentIndent);
    return this.parsePlainValue(text, parentIndent);
  }

  // The node on the lines after a value that is empty on its own line.
  private parseBlockValue(parentIndent: number, allowIndentless: boolean): unknown {
    this.skipIgnored();
    const next = this.lineAt(this.index);
    if (next === undefined) return null;
    if (next.indent > parentIndent)
      return this.parseNode(next.indent, parentIndent, allowIndentless);
    if (allowIndentless && next.indent === parentIndent && isSequenceEntry(next.text)) {
      return this.parseSequence(parentIndent);
    }
    return null;
  }

  private parseFlowValue(text: string, parentIndent: number): unknown {
    return new FlowParser(
      text,
      this.anchors,
      this.merges,
      (quoted) => {
        const next = this.lineAt(this.index);
        if (next === undefined) return undefined;
        if (quoted) {
          // Inside a quote, `#` and brackets are content: every non-blank line is indented past the parent.
          if (!isSeparationOnly(next.raw) && next.indent <= parentIndent) return undefined;
        } else {
          // Continuation lines are more indented than the parent; a closing bracket may sit at its indentation.
          const content = !isSeparationOnly(next.text);
          if (content && next.indent < parentIndent) return undefined;
          if (content && next.indent === parentIndent && !/^[\]}]/.test(next.text))
            return undefined;
        }
        this.index++;
        return next.raw.slice(next.indent);
      },
      this.depth,
      this.lines[this.index - 1]!.comment,
    ).parse();
  }

  private parsePlainValue(value: string, parentIndent: number): unknown {
    const first = this.lines[this.index - 1];
    if (/:(?:[ \t]|$)/.test(value)) this.fail(first!, "Invalid colon in plain scalar");
    if (value.startsWith("%")) this.fail(first!, directiveIndicatorError);
    let output = value;
    let terminated = first!.comment;
    while (!terminated) {
      const blankLines = this.skipBlankLines();
      const next = this.lineAt(this.index);
      if (next === undefined || next.indent <= parentIndent) break;
      this.rejectTabIndent(next);
      // Quotes in plain continuations are literal.
      const content = next.raw.slice(next.indent);
      const comment = content.search(/(?:^|[ \t])#/);
      const text = trimWhiteEnd(comment === -1 ? content : content.slice(0, comment));
      if (text.length === 0) break;
      if (/:(?:[ \t]|$)/.test(text)) this.fail(next, "Invalid colon in plain scalar");
      this.rejectTabIndentedBlankLines(blankLines, parentIndent);
      output += foldLineBreak(blankLines) + text;
      this.index++;
      terminated = comment !== -1;
    }
    this.plainText = output;
    return parseScalar(output);
  }

  private parseQuotedValue(value: string, parentIndent: number): unknown {
    const quote = value[0];
    let output = quote;
    let line = value.slice(1);
    while (true) {
      const end = closingQuote(line, quote!, 0);
      if (end !== -1) {
        const rest = line.slice(end + 1);
        if (!isSeparationOnly(rest) && !/^[ \t]+#/.test(rest)) {
          throw new SyntaxError("Unexpected content after quoted YAML scalar");
        }
        return parseScalar(output + line.slice(0, end + 1));
      }
      if (quote === '"' && endsWithEscape(line)) {
        output += line.slice(0, -1);
      } else {
        const blankLines = this.skipBlankLines();
        this.rejectTabIndentedBlankLines(blankLines, parentIndent);
        output += trimFoldedEnd(line, quote!) + foldLineBreak(blankLines);
      }
      const next = this.lineAt(this.index++);
      if (next === undefined) throw new SyntaxError("Unterminated quoted YAML scalar");
      this.rejectTabIndent(next);
      if (!isSeparationOnly(next.raw) && next.indent <= parentIndent) {
        this.fail(next, "Invalid quoted scalar indentation");
      }
      line = trimWhiteStart(next.raw);
    }
  }

  private parseBlockScalar(indicator: string, parentIndent: number): string {
    const style = indicator[0];
    const chomp = indicator.includes("-") ? "strip" : indicator.includes("+") ? "keep" : "clip";
    const explicitIndent = Number.parseInt(indicator.replace(/[^1-9]/g, ""), 10);
    const start = this.index;
    let end = start;
    let contentIndent = Number.isNaN(explicitIndent) ? undefined : parentIndent + explicitIndent;
    let hasContent = false;

    while (end < this.documentEnd) {
      const line = this.lines[end];
      // Only spaces make a line empty; a tab after the indentation is content.
      if (/[^ ]/.test(line!.raw)) {
        if (contentIndent === undefined && line!.indent > parentIndent) {
          // The first non-empty line sets the indentation, which no leading empty line may exceed.
          const deeper = this.lines.slice(start, end).find((empty) => empty.indent > line!.indent);
          if (deeper !== undefined) {
            this.fail(
              deeper,
              "Leading empty lines cannot be more indented than the block scalar content",
            );
          }
          contentIndent = line!.indent;
        }
        if (contentIndent !== undefined && line!.indent >= contentIndent) {
          hasContent = true;
        } else {
          this.rejectTabIndent(line!);
          // A less indented line or comment ends the scalar.
          if (line!.indent <= parentIndent || line!.text.length === 0) break;
          this.fail(line!, `Expected block scalar indentation of ${contentIndent} spaces`);
        }
      }
      end++;
    }

    // Whitespace past the indentation is content only once the scalar has a content line.
    const content = this.lines
      .slice(start, end)
      .map((line) => (hasContent ? line.raw.slice(contentIndent) : ""));
    this.index = end;

    let contentEnd = content.length;
    while (contentEnd > 0 && content[contentEnd - 1]!.length === 0) contentEnd--;
    const trailingBreaks =
      Math.max(0, content.length - contentEnd - (end === this.lines.length ? 1 : 0)) +
      (contentEnd > 0 && start + contentEnd < this.lines.length ? 1 : 0);
    content.length = contentEnd;

    let output = "";
    if (style === "|") {
      output = content.join("\n");
    } else {
      let blankLines = 0;
      let previousMoreIndented: boolean | undefined;
      for (const line of content) {
        if (line.length === 0) {
          blankLines++;
        } else {
          const moreIndented = line.startsWith(" ") || line.startsWith("\t");
          const hardBreak = moreIndented || previousMoreIndented === true;
          if (previousMoreIndented === undefined) output += "\n".repeat(blankLines);
          else if (blankLines === 0) output += hardBreak ? "\n" : " ";
          else output += "\n".repeat(blankLines + (hardBreak ? 1 : 0));
          output += line;
          blankLines = 0;
          previousMoreIndented = moreIndented;
        }
      }
    }
    if (chomp === "keep") return output + "\n".repeat(trailingBreaks);
    return chomp === "clip" && contentEnd > 0 && trailingBreaks > 0 ? `${output}\n` : output;
  }

  private rejectTabIndent(line: Line): void {
    if (line.tabIndent) this.fail(line, "Tabs cannot be used for YAML indentation");
  }

  private rejectTabIndentedBlankLines(count: number, parentIndent: number): void {
    for (let index = this.index - count; index < this.index; index++) {
      const line = this.lines[index];
      if (line!.indent <= parentIndent) this.rejectTabIndent(line!);
    }
  }

  private isBlank(line: Line | undefined): boolean {
    return line !== undefined && isSeparationOnly(line.raw);
  }

  private skipBlankLines(): number {
    const start = this.index;
    while (this.isBlank(this.lineAt(this.index))) this.index++;
    return this.index - start;
  }

  private skipIgnored(): void {
    while (this.index < this.documentEnd) {
      const line = this.lines[this.index];
      if (isSeparationOnly(line!.text)) {
        this.index++;
      } else {
        this.rejectTabIndent(line!);
        return;
      }
    }
  }

  private fail(line: Line, message: string): never {
    throw yamlError(message, line.number);
  }
}

/** Read up to `limit` documents. */
export const readDocuments = (input: string, limit?: number): Result<Array<unknown>, YamlError> => {
  const raws = (input.includes("\r") ? input.replace(/\r\n?/g, "\n") : input).split("\n");
  const parser = new YamlParser(raws.map((raw, index) => makeLine(raw, index + 1)));
  try {
    return Result.ok(parser.parseStream(limit));
  } catch (cause) {
    if (YamlError.is(cause)) return Result.error(cause);
    // A SyntaxError of ours, or a RangeError: an escape past the last code point, or properties nested deeper
    // than the stack.
    const message = cause instanceof Error ? cause.message : String(cause);
    return Result.error(yamlError(message, parser.lineNumber));
  }
};
