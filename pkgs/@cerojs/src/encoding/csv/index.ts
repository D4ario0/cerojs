/**
 * Read and write CSV as typed objects.
 *
 * It starts with `line.split(",")`, and works until a customer is called `Lee, Jo`. Then someone moves a
 * column in Excel, and `row[3]` is another field, without an error.
 *
 * Here you name the columns once, and work with `row.total`. They are found by their header, so their order in
 * the file does not matter, and a file that lacks one is a `CsvError`. Both directions work on a whole text,
 * or on a stream for files of any size.
 *
 * Every cell is text, so `001` stays `001`. Check and convert cells with `Schema`.
 *
 * @example
 * ```ts
 * import { Csv } from "cerojs/encoding";
 *
 * const Orders = Csv.table({
 *   id: "Order",
 *   customer: "Customer name",
 *   total: "Total",
 * });
 *
 * Orders.encode([{ id: "001", customer: "Lee, Jo", total: "9.50" }]);
 * // Ok('Order,Customer name,Total\r\n001,"Lee, Jo",9.50\r\n')
 *
 * Orders.decode('Total,Order,Customer name\n9.50,001,"Lee, Jo"');
 * // Ok([{ id: "001", customer: "Lee, Jo", total: "9.50" }])
 * ```
 * @module
 */

import { Result } from "../../result.ts";
import { Stream, type Source, type SourceError } from "../../stream/index.ts";
import { messageOf, writing, type NotWritable } from "../not-writable.ts";
import type { Utf8Error } from "../utf8.ts";
import { CsvError, Parser, type Row } from "./parser.ts";

export { CsvError };

/** A column that a file may not have. */
export interface OptionalColumn {
  readonly "~optional": string;
}

/** Mark a column that a file may not have. Its value is `undefined` then, and an empty cell when written. */
export const optional = (header: string): OptionalColumn => ({ "~optional": header });

/** The columns in order: their headers, or an object from the name in code to the header in the file. */
export type Columns = readonly string[] | { readonly [name: string]: string | OptionalColumn };

type Flat<T> = { [K in keyof T]: T[K] } & {};
type OptionalNames<C> = { [K in keyof C]: C[K] extends OptionalColumn ? K : never }[keyof C];
type RowOf<C extends Columns> = C extends readonly string[]
  ? { [Name in C[number]]: string }
  : Flat<
      { [K in Exclude<keyof C, OptionalNames<C>>]: string } & {
        [K in OptionalNames<C>]?: string | undefined;
      }
    >;

/** The row type of a table. */
export type Infer<T> = T extends Table<infer Value> ? Value : never;

/** How the text is laid out. */
export interface Format {
  /** What separates cells. Default: `","`. Excel uses `";"` where the decimal separator is a comma. */
  readonly delimiter?: string;
}

/** How to read a file, and when to give up on it. */
export interface ReadFormat extends Format {
  /** Longest accepted row, in UTF-16 code units, against a quote that is never closed. Default: 1 Mi. */
  readonly maxRow?: number;
}

/** How to write a file, for people or for programs. */
export interface WriteFormat extends Format {
  /**
   * For files that people open in Excel or a similar program. It starts the file with a byte order mark,
   * without which Excel garbles accents, and puts a `'` before text that would run as a formula, which
   * matters when the text comes from users. Default: `false`.
   */
  readonly excel?: boolean;
}

/** How to read and write a table. */
export interface TableOptions extends ReadFormat, WriteFormat {
  /**
   * Whether the first row names the columns. Default: `true`. Without it, cells are taken by position, in
   * the order of the definition, and every row needs all of them.
   */
  readonly header?: boolean;
}

/** A CSV layout described with {@link table}. */
export interface Table<Value> {
  /** Write rows as text, with the header. A cell that is not text is a `NotWritable`. */
  encode(rows: Iterable<Value>): Result<string, NotWritable>;
  /**
   * Read a whole text. Columns are found by their header, in any order, and others are ignored.
   *
   * @returns `CsvError` for malformed text, a missing or repeated column, or a row of another length.
   */
  decode(text: string): Result<Value[], CsvError>;
  /**
   * Write rows as they come, as bytes for a response or upload.
   *
   * @example
   * ```ts
   * return new Response(Orders.write(rows).toReadable(), { headers: { "content-type": "text/csv" } });
   * ```
   */
  write<S extends Source<Value | Result<Value, any>>>(
    rows: S,
  ): Stream<Uint8Array<ArrayBuffer>, SourceError<S> | NotWritable>;
  /**
   * Read bytes as they arrive, such as `request.body`, without holding the file in memory.
   *
   * @example
   * ```ts
   * const saved = await Orders.read(request.body)
   *   .map(row => Schema.parse(Order, row))
   *   .chunks(100)
   *   .forEach(orders => save(orders));
   * ```
   */
  read<S extends Source<Uint8Array | Result<Uint8Array, any>>>(
    bytes: S,
  ): Stream<Value, SourceError<S> | Utf8Error | CsvError>;
}

const MAX_ROW = 1024 * 1024;

/**
 * Name the columns of a CSV file, in order.
 *
 * It always gives a table. If two columns have the same header, there is none, one is named with a number, whose
 * place JavaScript would change, or the delimiter is not one character, then reading and writing with it fail.
 *
 * @param columns - An array when the headers are good names in code, or an object from name to header.
 *
 * @example
 * ```ts
 * import { Csv } from "cerojs/encoding";
 *
 * const Products = Csv.table(["sku", "name", "price"]);
 * type Product = Csv.Infer<typeof Products>; // { sku: string; name: string; price: string }
 *
 * const People = Csv.table({
 *   name: "Full name",
 *   email: "E-mail",
 *   phone: Csv.optional("Phone"),
 * }, { delimiter: ";", excel: true });
 * ```
 */
export function table<const C extends Columns>(
  columns: C,
  options: TableOptions = {},
): Table<RowOf<C>> {
  const { header: hasHeader = true } = options;
  const all: Column[] = Array.isArray(columns)
    ? columns.map((name: string) => ({ name, header: name, optional: false }))
    : Object.entries(columns).map(([name, column]) =>
        typeof column === "string"
          ? { name, header: column, optional: false }
          : { name, header: column["~optional"], optional: true },
      );
  const headers = all.map((column) => column.header);
  /** Throws if the definition is wrong. Everything that a table does starts with it. */
  const check = () => {
    // JavaScript moves such keys to the front, which would change the order of the columns.
    const moved = Array.isArray(columns) ? undefined : all.find(({ name }) => /^\d+$/.test(name));
    if (moved)
      throw new TypeError(`${moved.name} cannot name a column, since numbers lose their place`);
    if (all.length === 0 || new Set(headers).size !== all.length)
      throw new TypeError("a table needs at least one column, each with its own header");
  };
  const openWriter = () => {
    check();
    const { start, row } = writer(options);
    return { start: start + (hasHeader ? row(headers, false) : ""), row };
  };
  const openParser = () => {
    check();
    return parserOf(options);
  };

  /** Turns the rows of one file into values. */
  const reader = () => {
    let positions: number[] | undefined = hasHeader ? undefined : all.map((_, index) => index);
    let width = all.length;
    return {
      *rows(rows: Iterable<Row>): Generator<RowOf<C>> {
        for (const { cells, line } of rows) {
          if (!positions) {
            positions = locate(all, cells, line);
            width = cells.length;
            continue;
          }
          if (cells.length !== width) {
            throw CsvError.make({
              message: `Line ${line}: expected ${width} cells, got ${cells.length}`,
              line,
            });
          }
          yield Object.fromEntries(
            all.map(({ name }, index) => [name, cells[positions![index]!]]),
          ) as RowOf<C>;
        }
      },
      finish() {
        if (!positions)
          throw CsvError.make({ message: "Line 1: the file is empty, expected a header", line: 1 });
      },
    };
  };

  const toCells = (row: Record<string, unknown>): string[] =>
    all.map(({ name, optional }) => {
      const cell = row[name] ?? (optional ? "" : undefined);
      if (typeof cell !== "string")
        throw new TypeError(`${name} must be a string, got ${typeof cell}`);
      return cell;
    });

  return {
    encode: (rows) =>
      writing("CSV", () => {
        const write = openWriter();
        let out = write.start;
        for (const row of rows) out += write.row(toCells(row as Record<string, unknown>));
        return out;
      }),
    decode: (text) =>
      attempt(() => {
        const parser = openParser();
        const values = reader();
        const out = [...values.rows(parser.push(text)), ...values.rows(parser.finish())];
        values.finish();
        return out;
      }),
    write: (rows) =>
      generate(async function* () {
        const opened = writing("CSV", openWriter);
        if (!opened.ok) return yield opened;
        const { start, row: line } = opened.value;
        if (start) yield start;
        yield* (Stream.from(rows) as Stream<unknown, any>).map((row) =>
          writing("CSV", () => line(toCells(row as Record<string, unknown>))),
        );
      }).encodeText(),
    read: (bytes) => {
      const text = (Stream.from(bytes) as Stream<Uint8Array, any>).decodeText();
      return generate(async function* () {
        try {
          const parser = openParser();
          const values = reader();
          for await (const piece of text) {
            if (!piece.ok) return yield piece;
            yield* values.rows(parser.push(piece.value));
          }
          yield* values.rows(parser.finish());
          values.finish();
        } catch (cause) {
          yield Result.error(asCsvError(cause));
        }
      });
    },
  };
}

/**
 * Read text into rows of cells, header included, when you do not know the columns in advance. Rows can
 * have different lengths. Empty lines are skipped.
 */
export const parse = (text: string, format: ReadFormat = {}): Result<string[][], CsvError> =>
  attempt(() => {
    const parser = parserOf(format);
    return [...parser.push(text), ...parser.finish()].map((row) => row.cells);
  });

/** Write rows of cells, when you do not know the columns in advance. */
export const stringify = (
  rows: Iterable<readonly string[]>,
  format: WriteFormat = {},
): Result<string, NotWritable> =>
  writing("CSV", () => {
    const write = writer(format);
    let out = write.start;
    for (const cells of rows) out += write.row(cells);
    return out;
  });

// -- the parts ----------------------------------------------------------------------------------------

interface Column {
  readonly name: string;
  readonly header: string;
  readonly optional: boolean;
}

/** Where each column is in a file with this header. A missing optional one is at -1. */
function locate(columns: readonly Column[], header: readonly string[], line: number): number[] {
  const found = header.map((cell) => cell.trim());
  const fail = (message: string): never => {
    throw CsvError.make({ message: `Line ${line}: ${message}`, line });
  };
  const missing = columns.filter(
    (column) => !column.optional && !found.includes(column.header.trim()),
  );
  if (missing.length > 0)
    fail(`missing columns: ${missing.map((column) => column.header).join(", ")}`);
  return columns.map((column) => {
    const at = found.indexOf(column.header.trim());
    if (at !== found.lastIndexOf(column.header.trim()))
      fail(`the column ${column.header} appears more than once`);
    return at;
  });
}

function checkDelimiter({ delimiter = "," }: Format): string {
  if (delimiter.length !== 1 || /["\r\n]/.test(delimiter)) {
    throw new TypeError(
      `the delimiter must be one character other than a quote or line break, got ${JSON.stringify(delimiter)}`,
    );
  }
  return delimiter;
}

const parserOf = (format: ReadFormat) =>
  new Parser(checkDelimiter(format), format.maxRow ?? MAX_ROW);

// Programs run a cell as a formula when it starts with one of these. Signed numbers and a lone sign are safe.
const FORMULA = /^(?:[=@\t\r]|[+-](?![\d.,]*$))/;

function writer(format: WriteFormat) {
  const delimiter = checkDelimiter(format);
  const quote = (cell: string) =>
    cell.includes(delimiter) || /["\r\n]/.test(cell) ? `"${cell.replaceAll('"', '""')}"` : cell;
  return {
    start: format.excel ? "\uFEFF" : "",
    row(cells: readonly string[], escape = format.excel): string {
      const line = cells
        .map((cell) => quote(escape && FORMULA.test(cell) ? `'${cell}` : cell))
        .join(delimiter);
      // An empty line would be skipped when read.
      return `${line || '""'}\r\n`;
    },
  };
}

/** A stream that starts the generator again each time it is read. */
const generate = (open: () => AsyncGenerator<unknown>): Stream<any, any> =>
  Stream.from({ [Symbol.asyncIterator]: open });

/** A `CsvError` as it is, and anything else as the cause of one. */
const asCsvError = (cause: unknown): CsvError =>
  CsvError.is(cause)
    ? cause
    : CsvError.make({ message: `Could not read CSV: ${messageOf(cause)}`, line: 0, cause });
const attempt = <T>(run: () => T) => Result.try(run, asCsvError) as Result<T, CsvError>;
