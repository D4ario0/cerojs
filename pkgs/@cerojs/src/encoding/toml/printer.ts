type Table = Record<string, unknown>;
type Path = readonly (string | number)[];

const fail = (message: string, path: Path): never => {
  throw new TypeError(`${message}${path.length > 0 ? ` at ${path.join(".")}` : ""}`);
};

const isTable = (value: unknown): value is Table => {
  if (typeof value !== "object" || value === null || Array.isArray(value)) return false;
  const prototype = Object.getPrototypeOf(value);
  return prototype === Object.prototype || prototype === null;
};
const isTableArray = (value: unknown): value is Table[] =>
  Array.isArray(value) &&
  value.length > 0 &&
  value.every((item) => isTable(item) && typeof item.toJSON !== "function");

const ESCAPES: Record<string, string> = {
  "\b": "\\b",
  "\t": "\\t",
  "\n": "\\n",
  "\f": "\\f",
  "\r": "\\r",
  '"': '\\"',
  "\\": "\\\\",
};
const escape = (text: string, pattern: RegExp): string =>
  text
    .toWellFormed()
    .replace(
      pattern,
      (char) => ESCAPES[char] ?? `\\u${char.charCodeAt(0).toString(16).padStart(4, "0")}`,
    );

const writeText = (text: string): string =>
  text.includes("\n")
    ? // The line break after the opening quotes is not part of the text.
      `"""\n${escape(text, /[\u0000-\u0008\u000B-\u001F\u007F"\\]/g)}"""`
    : `"${escape(text, /[\u0000-\u001F\u007F"\\]/g)}"`;

const writeKey = (key: string): string =>
  /^[A-Za-z0-9_-]+$/.test(key) ? key : `"${escape(key, /[\u0000-\u001F\u007F"\\]/g)}"`;

function writeNumber(value: number): string {
  if (Number.isNaN(value)) return "nan";
  if (!Number.isFinite(value)) return value > 0 ? "inf" : "-inf";
  if (Object.is(value, -0)) return "-0.0";
  const text = String(value);
  // TOML integers have a range, so a larger whole number is written as a float.
  return Number.isInteger(value) && !Number.isSafeInteger(value) && !text.includes("e")
    ? `${text}.0`
    : text;
}

/** Apply `toJSON`, except to a `Date`, because TOML has a date type. */
const prepare = (value: unknown, key: string): unknown => {
  if (value instanceof Date || typeof value !== "object" || value === null) return value;
  const { toJSON } = value as { toJSON?: unknown };
  return typeof toJSON === "function" ? Reflect.apply(toJSON, value, [key]) : value;
};

function writeInline(raw: unknown, path: Path, parents: readonly unknown[]): string {
  const value = prepare(raw, String(path.at(-1) ?? ""));
  if (typeof value === "string") return writeText(value);
  if (typeof value === "number") return writeNumber(value);
  if (typeof value === "boolean") return String(value);
  if (value instanceof Date)
    return Number.isNaN(value.getTime()) ? fail("invalid date", path) : value.toISOString();
  if (parents.includes(value)) fail("circular reference", path);
  if (Array.isArray(value)) {
    return `[${value.map((item, index) => writeInline(item, [...path, index], [...parents, value])).join(", ")}]`;
  }
  if (isTable(value)) {
    const entries = Object.entries(value)
      .filter(([, item]) => item !== undefined)
      .map(
        ([key, item]) =>
          `${writeKey(key)} = ${writeInline(item, [...path, key], [...parents, value])}`,
      );
    return entries.length > 0 ? `{ ${entries.join(", ")} }` : "{}";
  }
  return fail(
    value === null
      ? "there is no null in TOML"
      : `cannot write ${typeof value === "object" ? "a class instance" : `a ${typeof value}`}`,
    path,
  );
}

/** Write a table, plain values first. A value after a nested table header would belong to the nested table. */
function writeTable(
  table: Table,
  path: Path,
  header: string,
  parents: readonly unknown[],
  out: string[],
): void {
  if (parents.includes(table)) fail("circular reference", path);
  const inside = [...parents, table];
  const values: string[] = [];
  const nested: [string, Table | Table[]][] = [];
  for (const [key, raw] of Object.entries(table)) {
    const value = prepare(raw, key);
    if (value === undefined) continue;
    if (isTable(value) || isTableArray(value)) nested.push([key, value]);
    else values.push(`${writeKey(key)} = ${writeInline(value, [...path, key], inside)}`);
  }
  // A table with nothing but other tables needs no header of its own.
  const lines =
    header && (header.startsWith("[[") || values.length > 0 || nested.length === 0)
      ? [header, ...values]
      : values;
  if (lines.length > 0) out.push(lines.join("\n"));
  for (const [key, value] of nested) {
    const at = [...path, key];
    const name = at
      .filter((part) => typeof part === "string")
      .map(writeKey)
      .join(".");
    if (Array.isArray(value))
      value.forEach((item, index) => writeTable(item, [...at, index], `[[${name}]]`, inside, out));
    else writeTable(value, at, `[${name}]`, inside, out);
  }
}

export function printToml(raw: unknown): string {
  const value = prepare(raw, "");
  if (!isTable(value)) return fail("a document must be an object", []);
  const out: string[] = [];
  writeTable(value, [], "", [], out);
  return out.length > 0 ? `${out.join("\n\n")}\n` : "";
}
