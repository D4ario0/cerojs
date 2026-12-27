// YAML printer, ported from Effect's `effect/encoding/Yaml` (MIT, https://github.com/Effect-TS/effect).
// Its behavior is based on `yaml` 2.9.0 (ISC, Copyright Eemeli Aro, see parser.ts).

import {
  depthError,
  hasOwn,
  maxDepth,
  mayBeCoreNonString,
  resolvePlain,
  type YamlRecord,
} from "./parser.ts";

// Escape YAML 1.2 non-printables (§5.1), BOM (§5.4), and YAML 1.1 line/paragraph separators.
const isNonPrintableCode = (code: number): boolean =>
  (code < 0x20 && code !== 0x09 && code !== 0x0a && code !== 0x0d) ||
  (code >= 0x7f && code <= 0x9f) ||
  code === 0x2028 ||
  code === 0x2029 ||
  code === 0xfeff ||
  code === 0xfffe ||
  code === 0xffff;

// Whether `text` holds a non-printable code unit or a lone surrogate.
const hasNonPrintable = (text: string): boolean => {
  for (let index = 0; index < text.length; index++) {
    const code = text.charCodeAt(index);
    if (isNonPrintableCode(code)) return true;
    if (code >= 0xd800 && code <= 0xdfff) {
      // A surrogate pair is printable; a lone surrogate is not.
      const next = text.charCodeAt(index + 1);
      if (code > 0xdbff || !(next >= 0xdc00 && next <= 0xdfff)) return true;
      index++;
    }
  }
  return false;
};

// Closed YAML 1.1 quoting list: case-insensitive nulls/booleans/non-finite numbers,
// numeric separators and base prefixes, and full-width dates/times. This is not general
// YAML 1.1 compatibility: `1:20` and `0b101`, for example, remain plain.
const lenientNonString = /^(?:null|~|true|false|y|n|yes|no|on|off|[-+]?\.inf|\.nan)$/i;

const lenientTimestamp =
  /^[0-9]{4}-[0-9]{2}-[0-9]{2}(?:(?:[Tt]|[ \t]+)[0-9]{2}:[0-9]{2}:[0-9]{2}(?:\.[0-9]*)?(?:[ \t]*(?:Z|[-+][0-9]{1,2}(?::[0-9]{2})?))?)?$/;

const lenientNumber =
  /^[-+]?(?:0x[0-9a-f]+|0o[0-7]+|(?:[0-9]+(?:\.[0-9]*)?|\.[0-9]+)(?:e[-+]?[0-9]+)?)$/i;

const isLenientNonString = (text: string): boolean =>
  lenientNonString.test(text) ||
  lenientTimestamp.test(text) ||
  lenientNumber.test(text.replace(/_/g, ""));

// Extend the core prefilter for `_`-prefixed numbers and YAML 1.1 booleans.
const mayBeLenientNonString = (code: number): boolean =>
  mayBeCoreNonString(code) ||
  code === 95 ||
  code === 121 ||
  code === 89 ||
  code === 111 ||
  code === 79;

// A code unit JavaScript's `\s` matches.
const isSpaceCode = (code: number): boolean =>
  code === 0x20 ||
  (code >= 0x09 && code <= 0x0d) ||
  code === 0xa0 ||
  code === 0x1680 ||
  (code >= 0x2000 && code <= 0x200a) ||
  code === 0x2028 ||
  code === 0x2029 ||
  code === 0x202f ||
  code === 0x205f ||
  code === 0x3000 ||
  code === 0xfeff;

const isPlainSafe = (text: string): boolean => {
  if (text.length === 0 || text.trim() !== text) return false;
  if (/^[,[\]{}#&*!|>'"%@`]/.test(text) || /^[-?:](?:\s|$)/.test(text)) return false;
  // Not a document marker under §9.1.3, but js-yaml reads `---x` at the start of a line as one.
  if (/^(?:---|\.\.\.)/.test(text) || hasNonPrintable(text)) return false;
  for (let index = 0; index < text.length; index++) {
    const code = text.charCodeAt(index);
    if (code === 0x09 || code === 0x0a || code === 0x0d) return false;
    if (code === 0x3a) {
      if (index + 1 === text.length || isSpaceCode(text.charCodeAt(index + 1))) return false;
    } else if (code === 0x23 && index > 0 && isSpaceCode(text.charCodeAt(index - 1))) {
      return false;
    }
  }
  const first = text.charCodeAt(0);
  if (!mayBeLenientNonString(first)) return true;
  return typeof resolvePlain(text) === "string" && !isLenientNonString(text);
};

const doubleQuoteEscapes: Record<string, string> = {
  "\0": "\\0",
  "\x07": "\\a",
  "\b": "\\b",
  "\t": "\\t",
  "\n": "\\n",
  "\v": "\\v",
  "\f": "\\f",
  "\r": "\\r",
  "\x1b": "\\e",
  '"': '\\"',
  "\\": "\\\\",
  "\u0085": "\\N",
  "\u2028": "\\L",
  "\u2029": "\\P",
};

const escapeCode = (code: number): string =>
  code < 0x100
    ? `\\x${code.toString(16).padStart(2, "0")}`
    : `\\u${code.toString(16).padStart(4, "0")}`;

const doubleQuote = (text: string): string => {
  let output = "";
  let start = 0;
  for (let index = 0; index < text.length; index++) {
    const code = text.charCodeAt(index);
    let escape: string | undefined;
    if (
      code === 0x22 ||
      code === 0x5c ||
      code < 0x20 ||
      (code >= 0x7f && code <= 0x9f) ||
      code >= 0x2028
    ) {
      if (code >= 0xd800 && code <= 0xdfff) {
        // A surrogate pair is copied as is; a lone surrogate is escaped.
        const next = text.charCodeAt(index + 1);
        if (code <= 0xdbff && next >= 0xdc00 && next <= 0xdfff) {
          index++;
          continue;
        }
        escape = escapeCode(code);
      } else if (
        code === 0x2028 ||
        code === 0x2029 ||
        code === 0xfeff ||
        code === 0xfffe ||
        code === 0xffff
      ) {
        escape = code === 0x2028 ? "\\L" : code === 0x2029 ? "\\P" : escapeCode(code);
      } else if (code < 0x2028) {
        const character = text[index];
        escape = hasOwn.call(doubleQuoteEscapes, character!)
          ? doubleQuoteEscapes[character!]
          : escapeCode(code);
      }
    }
    if (escape !== undefined) {
      output += text.slice(start, index) + escape;
      start = index + 1;
    }
  }
  return `"${output}${text.slice(start)}"`;
};

const printSingleLine = (text: string): string => (isPlainSafe(text) ? text : doubleQuote(text));

// YAML 1.2.2 §7.4.2 limits an implicit key to 1024 characters, including quotes.
const implicitKeyLimit = 1024;

// The unquoted merge key would be processed by `parse`, so it is always quoted.
const printKey = (key: string, path: () => string): string => {
  const printed = key === "<<" ? doubleQuote(key) : printSingleLine(key);
  if (printed.length > implicitKeyLimit) {
    throw new TypeError(
      `cannot write a key of ${printed.length} characters (the limit is ${implicitKeyLimit}) at ${path()}`,
    );
  }
  return printed;
};

// Indentation strings, built once per width.
const pads: Array<string> = [];

const pad = (width: number): string => pads[width] ?? (pads[width] = " ".repeat(width));

const printNumber = (value: number): string => {
  if (Number.isNaN(value)) return ".nan";
  if (value === Number.POSITIVE_INFINITY) return ".inf";
  if (value === Number.NEGATIVE_INFINITY) return "-.inf";
  if (Object.is(value, -0)) return "-0.0";
  return String(value);
};

// Use a literal block only when lines need no escaping or surrounding-whitespace preservation.
const literalBlock = (
  text: string,
): { readonly header: string; readonly lines: Array<string> } | undefined => {
  // A backward scan, since a trailing `\n+` pattern retries from every newline of an interior run.
  let end = text.length;
  while (end > 0 && text[end - 1] === "\n") end--;
  const body = text.slice(0, end);
  if (body.length === 0 || /\r/.test(body) || hasNonPrintable(body)) return undefined;
  const lines = body.split("\n");
  if (lines.some((line) => line.trim() !== line)) return undefined;
  // Kept line breaks beyond the first become empty lines inside the scalar.
  const trailing = text.length - body.length;
  for (let index = 1; index < trailing; index++) lines.push("");
  return { header: trailing === 0 ? "|-" : trailing === 1 ? "|" : "|+", lines };
};

const isIdentifier = (key: string): boolean => /^[A-Za-z_$][\w$]*$/.test(key);

class Printer {
  readonly lines: Array<string> = [];
  private readonly ancestors = new Set<object>();
  private readonly step: number;
  // The path of the node being printed, formatted only for error messages.
  private readonly root: string;
  private readonly trail: Array<string | number> = [];
  // Collections open around the node being printed.
  private depth = 0;

  constructor(step: number, root: string) {
    this.step = step;
    this.root = root;
  }

  private path(): string {
    let output = this.root;
    for (const segment of this.trail) {
      output +=
        typeof segment === "number"
          ? `[${segment}]`
          : isIdentifier(segment)
            ? `.${segment}`
            : `[${JSON.stringify(segment)}]`;
    }
    return output;
  }

  private fail(message: string): never {
    throw new TypeError(`${message} at ${this.path()}`);
  }

  // Print an already-converted value after `prefix`: "" at root, "-" for items, or "key:".
  node(value: unknown, indentation: number, prefix: string): void {
    switch (typeof value) {
      case "string":
        return this.scalar(value, indentation, prefix);
      case "number":
        return this.line(indentation, prefix, printNumber(value));
      case "boolean":
        return this.line(indentation, prefix, value ? "true" : "false");
      case "undefined":
        return this.fail("cannot write undefined");
      case "object":
        break;
      default:
        return this.fail(`cannot write a ${typeof value}`);
    }
    if (value === null) return this.line(indentation, prefix, "null");
    if (this.ancestors.has(value)) this.fail("circular reference");
    // Count empty collections too, matching `parse` and bounding recursion.
    if (this.depth === maxDepth) this.fail(depthError);
    this.depth++;
    this.collection(value, indentation, prefix);
    this.depth--;
  }

  private collection(value: object, indentation: number, prefix: string): void {
    if (Array.isArray(value)) {
      if (value.length === 0) return this.line(indentation, prefix, "[]");
      this.ancestors.add(value);
      const column = prefix === "" ? indentation : indentation + this.step;
      if (prefix !== "") this.line(indentation, prefix, "");
      // Preserve sparse positions; snapshot length so `toJSON` cannot extend iteration.
      for (let index = 0, length = value.length; index < length; index++) {
        this.trail.push(index);
        this.node(applyToJson(value[index], String(index)) ?? null, column, "-");
        this.trail.pop();
      }
      this.ancestors.delete(value);
      return;
    }
    const prototype = Object.getPrototypeOf(value);
    if (prototype !== Object.prototype && prototype !== null) {
      // Only a string name is safe to interpolate into the diagnostic.
      const name = prototype.constructor?.name;
      const label = typeof name === "string" && name.length > 0 ? name : "object";
      this.fail(`cannot write a ${label} instance without toJSON`);
    }
    this.ancestors.add(value);
    // A mapping starts on the line of its sequence dash and continues two
    // columns in, aligned with its first key.
    const item = prefix === "-";
    const column = prefix === "" ? indentation : item ? indentation + 2 : indentation + this.step;
    const start = this.lines.length;
    const path = () => this.path();
    for (const key of Object.keys(value)) {
      const entry = applyToJson((value as YamlRecord)[key], key);
      if (entry === undefined) continue;
      // The header waits for the first printed entry, so a mapping without one prints as `{}`.
      if (this.lines.length === start && !item && prefix !== "") this.line(indentation, prefix, "");
      const printed = printKey(key, path);
      this.trail.push(key);
      this.node(entry, column, `${printed}:`);
      this.trail.pop();
    }
    this.ancestors.delete(value);
    if (this.lines.length === start) return this.line(indentation, prefix, "{}");
    if (item) this.lines[start] = `${pad(indentation)}- ${this.lines[start]!.slice(column)}`;
  }

  private scalar(text: string, indentation: number, prefix: string): void {
    const block = text.includes("\n") ? literalBlock(text) : undefined;
    if (block === undefined) return this.line(indentation, prefix, printSingleLine(text));
    this.line(indentation, prefix, block.header);
    const indent = pad(indentation + this.step);
    for (const line of block.lines) this.lines.push(line.length === 0 ? "" : indent + line);
  }

  private line(indentation: number, prefix: string, text: string): void {
    const content = prefix === "" ? text : text === "" ? prefix : `${prefix} ${text}`;
    this.lines.push(indentation === 0 ? content : pad(indentation) + content);
  }
}

// Read `toJSON` once and preserve its receiver without consulting the method's `call` property.
const applyToJson = (value: unknown, key: string): unknown => {
  if ((typeof value === "object" && value !== null) || typeof value === "bigint") {
    const toJSON = (value as { readonly toJSON?: unknown }).toJSON;
    if (typeof toJSON === "function") return Reflect.apply(toJSON, value, [key]);
  }
  return value;
};

export const indentStep = (
  options: { readonly indent?: number | undefined } | undefined,
): number => {
  const indent = options?.indent ?? 2;
  if (!Number.isInteger(indent) || indent < 1)
    throw new TypeError(`indent must be a positive integer, got ${indent}`);
  return indent;
};

export const printDocument = (value: unknown, path: string, step: number): string => {
  const printer = new Printer(step, path);
  printer.node(applyToJson(value, ""), 0, "");
  return `${printer.lines.join("\n")}\n`;
};
