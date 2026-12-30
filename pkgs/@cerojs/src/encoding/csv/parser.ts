import { TaggedError } from "../../tagged-error.ts";

/** The text is not valid CSV, or does not have the expected columns. */
export class CsvError
  extends /* @__PURE__ */ TaggedError("CsvError")<{
    message: string;
    /**
     * The line of the file where the bad row starts, counted from 1. 0 when the table definition or an option is
     * invalid, or for an unexpected failure.
     */
    line: number;
    cause?: unknown;
  }> {}

/** A row, and the line of the file where the row starts. */
export interface Row {
  readonly cells: string[];
  readonly line: number;
}

const QUOTE = 34;
const LF = 10;
const CR = 13;

/**
 * Split CSV text into rows. The text can arrive in pieces that split at any character. Consume all rows from one
 * `push` call before the next call. `push` and `finish` yield the rows before a problem, then throw a `CsvError`.
 */
export class Parser {
  readonly #delimiter: number;
  readonly #maxRow: number;
  #state: "start" | "plain" | "quoted" | "closed" = "start";
  #cells: string[] = [];
  #cell = "";
  /** Length of the finished cells of this row. */
  #size = 0;
  #line = 1;
  #rowLine = 1;
  #afterReturn = false;
  #first = true;

  constructor(delimiter: string, maxRow: number) {
    this.#delimiter = delimiter.charCodeAt(0);
    this.#maxRow = maxRow;
  }

  *push(text: string): Generator<Row, void, undefined> {
    let at = 0;
    if (this.#first && text) {
      this.#first = false;
      if (text.charCodeAt(0) === 0xfeff) at = 1;
    }
    while (at < text.length) {
      if (this.#afterReturn) {
        // The second half of \r\n.
        this.#afterReturn = false;
        if (text.charCodeAt(at) === LF) {
          at++;
          continue;
        }
      }
      if (this.#state === "quoted") {
        const quote = text.indexOf('"', at);
        const end = quote < 0 ? text.length : quote;
        const part = text.slice(at, end);
        this.#cell += part;
        for (let n = part.indexOf("\n"); n >= 0; n = part.indexOf("\n", n + 1)) this.#line++;
        this.#checkSize();
        if (quote >= 0) this.#state = "closed";
        at = end + 1;
        continue;
      }

      const code = text.charCodeAt(at);
      if (code === QUOTE) {
        if (this.#state === "plain") this.#fail("a quote inside a cell that is not quoted");
        // After the closing one, a second quote stands for a quote in the text.
        if (this.#state === "closed") this.#cell += '"';
        this.#state = "quoted";
        at++;
      } else if (code === this.#delimiter) {
        this.#endCell();
        at++;
      } else if (code === LF || code === CR) {
        this.#afterReturn = code === CR;
        at++;
        const row = this.#endRow();
        if (row) yield row;
      } else {
        if (this.#state === "closed") this.#fail("text after a closing quote");
        let end = at + 1;
        for (; end < text.length; end++) {
          const next = text.charCodeAt(end);
          if (next === this.#delimiter || next === LF || next === CR || next === QUOTE) break;
        }
        this.#cell += text.slice(at, end);
        this.#state = "plain";
        this.#checkSize();
        at = end;
      }
    }
  }

  *finish(): Generator<Row, void, undefined> {
    if (this.#state === "quoted") this.#fail("a quoted cell is not closed");
    const row = this.#endRow();
    if (row) yield row;
  }

  #endCell(): void {
    this.#cells.push(this.#cell);
    this.#size += this.#cell.length + 1;
    this.#cell = "";
    this.#state = "start";
    this.#checkSize();
  }

  #endRow(): Row | undefined {
    // An empty line is not a row. A quoted empty cell is.
    const row =
      this.#cells.length === 0 && this.#state === "start"
        ? undefined
        : { cells: [...this.#cells, this.#cell], line: this.#rowLine };
    this.#cells = [];
    this.#cell = "";
    this.#size = 0;
    this.#state = "start";
    this.#rowLine = ++this.#line;
    return row;
  }

  #checkSize(): void {
    if (this.#size + this.#cell.length > this.#maxRow)
      this.#fail(`the row is longer than ${this.#maxRow}`);
  }

  #fail(reason: string): never {
    throw CsvError.make({ message: `Line ${this.#rowLine}: ${reason}`, line: this.#rowLine });
  }
}
