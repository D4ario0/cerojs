/**
 * Read and write CSV as typed objects.
 *
 * Code that calls `line.split(",")` works until a customer has the name `Lee, Jo`. Code that reads `row[3]` then
 * gets another field, without an error, when someone moves a column in Excel.
 *
 * With `Csv.table`, you name the columns once and use names such as `row.total`. Reading finds each column by its
 * header, so the column order in the file does not matter. A file without a required column is a `CsvError`. You
 * can read and write a whole text, or a stream for files of any size.
 *
 * Every cell is text, so `001` stays `001`. To validate and convert cells, use `Schema`.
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

/** A column that a file can omit. Create one with {@link optional}. */
export interface OptionalColumn {
  readonly "~optional": string;
}

/**
 * Mark a column that a file can omit. When the file has no such column, its value is `undefined`. When the file
 * has the column with an empty cell, the value is `""`. Writing an `undefined` value gives an empty cell.
 */
export const optional = (header: string): OptionalColumn => ({ "~optional": header });

/**
 * The columns, in order. Either an array of headers, or an object that maps each property name to a header or to
 * an {@link optional} column.
 */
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

/** The layout of CSV text. */
export interface Format {
  /** The character between cells. Default: `","`. Excel uses `";"` where the decimal separator is a comma. */
  readonly delimiter?: string;
}

/** Options for reading CSV text. */
export interface ReadFormat extends Format {
  /**
   * The longest accepted row, in UTF-16 code units. The limit stops a quote that never closes from using all
   * memory. Default: 1,048,576.
   */
  readonly maxRow?: number;
}

/** Options for writing CSV text. */
export interface WriteFormat extends Format {
  /**
   * Set `true` for files that people open in Excel or a similar program. `false`, the default, adds neither of
   * these:
   *
   * - A byte order mark at the start of the file. Without the mark, Excel garbles accented letters.
   * - A `'` before a cell that would run as a formula. This protects you when cells contain user input. The
   *   header row does not get the `'`.
   *
   * Reading removes the byte order mark, but not the `'`.
   */
  readonly excel?: boolean;
}

/** Options for {@link table}, for both reading and writing. */
export interface TableOptions extends ReadFormat, WriteFormat {
  /**
   * Whether the first row contains the column headers. Default: `true`. With `false`, writing adds no header row.
   * Reading then takes cells by position, in the order of the definition. Every row must have one cell for each
   * column, including optional columns.
   */
  readonly header?: boolean;
}

/** A CSV layout that {@link table} creates. */
export interface Table<Value> {
  /**
   * Write rows as text, with a header row unless the option `header` is `false`. A cell that is not a string gives
   * a `NotWritable`.
   */
  encode(rows: Iterable<Value>): Result<string, NotWritable>;
  /**
   * Read a whole text. By default, the header row gives the position of each column, in any order. `decode`
   * ignores columns that the definition does not have.
   *
   * @returns A `CsvError` for one of these:
   *   - malformed text
   *   - an empty text, when the table expects a header row
   *   - a missing or repeated column
   *   - a row with a different number of cells than the header row
   */
  decode(text: string): Result<Value[], CsvError>;
  /**
   * Write each row as it arrives, as bytes for a response or an upload.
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
   * The stream can fail after it delivers rows, with a `CsvError` for a bad line or a `Utf8Error` for bytes that
   * are not UTF-8. To accept all rows or none, do not commit until the stream ends without an error.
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
 * `table` always returns a `Table`, even for an invalid definition. Reading with an invalid table gives a
 * `CsvError`, and writing gives a `NotWritable`. A definition or option is invalid when:
 *
 * - two columns have equal headers
 * - there is no column
 * - a property name is only digits, because JavaScript would move that property to the front
 * - the `delimiter` is not one character, or is a quote or a line break
 *
 * @param columns - An array of headers, when the headers also work as property names. Otherwise an object that
 *   maps each property name to a header.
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
  /** Throw if the definition is invalid. Every method of the table calls `check` first. */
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

  /** Turn the rows of one file into values. */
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
 * Read text into rows of cells, including the header row, when you do not know the columns in advance. Rows can
 * have different lengths. `parse` skips empty lines.
 *
 * `parse` fails with a `CsvError` for one of these:
 *
 * - a quote in a wrong place, or a quoted cell that does not close
 * - a row longer than `maxRow`
 * - an invalid `delimiter`
 */
export const parse = (text: string, format: ReadFormat = {}): Result<string[][], CsvError> =>
  attempt(() => {
    const parser = parserOf(format);
    return [...parser.push(text), ...parser.finish()].map((row) => row.cells);
  });

/**
 * Write rows of cells, when you do not know the columns in advance. An invalid `delimiter` gives a `NotWritable`.
 */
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

/** The position of each column in the header row. A missing optional column has position -1. */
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

/** A stream that calls `open` for a new generator each time you read the stream. */
const generate = (open: () => AsyncGenerator<unknown>): Stream<any, any> =>
  Stream.from({ [Symbol.asyncIterator]: open });

/** Return a `CsvError` unchanged. Wrap any other value as the `cause` of a new `CsvError`. */
const asCsvError = (cause: unknown): CsvError =>
  CsvError.is(cause)
    ? cause
    : CsvError.make({ message: `Could not read CSV: ${messageOf(cause)}`, line: 0, cause });
const attempt = <T>(run: () => T) => Result.try(run, asCsvError) as Result<T, CsvError>;
