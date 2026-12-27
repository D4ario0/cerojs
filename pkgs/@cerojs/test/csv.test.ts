import { describe, expect, expectTypeOf, it } from "vite-plus/test";
import * as z from "zod";
import { Result, Schema, TaggedError, type AsyncResult } from "cerojs";
import { Csv, Utf8, type NotWritable } from "cerojs/encoding";
import { Stream } from "cerojs/stream";
import { expectError, expectOk } from "cerojs/testing";

const Orders = Csv.table({
  id: "Order",
  customer: "Customer name",
  note: Csv.optional("Note"),
});
type Order = Csv.Infer<typeof Orders>;
const Pair = Csv.table(["a", "b"]);

const all = <T>(stream: Stream<T, unknown>) =>
  expectOk(stream.toArray() as AsyncResult<T[], unknown>);
/** The bytes of a text, in pieces of `size`. */
const pieces = (text: string, size: number) => {
  const bytes = Utf8.encode(text);
  return Array.from({ length: Math.ceil(bytes.length / size) }, (_, i) =>
    bytes.slice(i * size, (i + 1) * size),
  );
};

describe("types", () => {
  it("come from the columns", () => {
    expectTypeOf<Order>().toEqualTypeOf<{
      id: string;
      customer: string;
      note?: string | undefined;
    }>();
    expectTypeOf<Csv.Infer<typeof Pair>>().toEqualTypeOf<{ a: string; b: string }>();
    expectTypeOf(Orders.decode("")).toEqualTypeOf<Result<Order[], Csv.CsvError>>();
    expectTypeOf(Orders.read(null)).toEqualTypeOf<Stream<Order, Csv.CsvError | Utf8.Utf8Error>>();
    expectTypeOf(Orders.write([] as Order[])).toEqualTypeOf<
      Stream<Uint8Array<ArrayBuffer>, NotWritable>
    >();
  });
});

describe("encode", () => {
  it("writes the columns in the order of the definition", () => {
    expect(
      expectOk(
        Orders.encode([
          { customer: "Lee, Jo", id: "001" },
          { id: "2", customer: 'a "b"', note: "x\ny" },
        ]),
      ),
    ).toBe('Order,Customer name,Note\r\n001,"Lee, Jo",\r\n2,"a ""b""","x\ny"\r\n');
    expect(expectOk(Pair.encode([]))).toBe("a,b\r\n");
  });

  it("takes another delimiter, and no header", () => {
    const table = Csv.table(["a", "b"], { delimiter: ";", header: false });
    expect(expectOk(table.encode([{ a: "1,5", b: "x;y" }]))).toBe('1,5;"x;y"\r\n');
  });

  it("excel adds the mark and disarms formulas, but not numbers", () => {
    const table = Csv.table(["v"], { excel: true });
    const cells = ["=1+1", "+A1", "-A1", "@x", "\tx", "-5", "+3.50", "-1,5", "a=b", "", "-"];
    expect(expectOk(table.encode(cells.map((v) => ({ v }))))).toBe(
      "\uFEFFv\r\n'=1+1\r\n'+A1\r\n'-A1\r\n'@x\r\n'\tx\r\n-5\r\n+3.50\r\n\"-1,5\"\r\na=b\r\n\"\"\r\n-\r\n",
    );
    expect(expectOk(Csv.table(["v"]).encode([{ v: "=1+1" }]))).toBe("v\r\n=1+1\r\n");
  });

  it("refuses a value that is not text", () => {
    expectError(Pair.encode([{ a: "1" } as never]), "NotWritable");
    expect(expectError(Pair.encode([{ a: 1, b: "" } as never]), "NotWritable").message).toContain(
      "a must be a string",
    );
  });
});

describe("decode", () => {
  it("finds columns by header, in any order, and ignores others", () => {
    expect(expectOk(Orders.decode(' Customer name ,Extra,Order\nJo,x,001\n"Lee, Jo",y,2'))).toEqual(
      [
        { id: "001", customer: "Jo", note: undefined },
        { id: "2", customer: "Lee, Jo", note: undefined },
      ],
    );
  });

  it("takes cells by position without a header", () => {
    expect(expectOk(Csv.table(["a", "b"], { header: false }).decode("1,2\n3,4"))).toEqual([
      { a: "1", b: "2" },
      { a: "3", b: "4" },
    ]);
    expect(expectOk(Csv.table(["a"], { header: false }).decode(""))).toEqual([]);
  });

  it("explains what is wrong, and where", () => {
    for (const [text, message, line] of [
      ["", "Line 1: the file is empty, expected a header", 1],
      ["\n\nOrder\n", "Line 3: missing columns: Customer name", 3],
      ["a,b", "Line 1: missing columns: Order, Customer name", 1],
      ["Order,Customer name,Order", "Line 1: the column Order appears more than once", 1],
      ['Order,Customer name\n1,"x\ny"\n2', "Line 4: expected 2 cells, got 1", 4],
      ["Order,Customer name\n1,2,3", "Line 2: expected 2 cells, got 3", 2],
      ['Order,Customer name\n1,"x', "Line 2: a quoted cell is not closed", 2],
      ['Order,Customer name\n1,x"y"', "Line 2: a quote inside a cell that is not quoted", 2],
      ['Order,Customer name\n1,"x"y', "Line 2: text after a closing quote", 2],
    ] as const) {
      expect(expectError(Orders.decode(text), "CsvError"), text).toMatchObject({ message, line });
    }
  });
});

describe("parse and stringify", () => {
  it("handle quotes, breaks, blank lines and a byte order mark", () => {
    expect(expectOk(Csv.parse('\uFEFFa, b ,"c""d"\r\n\r\n"",""\r1,"x\r\ny",\n'))).toEqual([
      ["a", " b ", 'c"d'],
      ["", ""],
      ["1", "x\r\ny", ""],
    ]);
    expect(expectOk(Csv.parse(""))).toEqual([]);
    expect(expectOk(Csv.parse('""'))).toEqual([[""]]);
    expect(expectOk(Csv.parse("a;b", { delimiter: ";" }))).toEqual([["a", "b"]]);
  });

  it("round-trip any cells", () => {
    const parts = ["a", "", '"', ",", "\n", "\r", "\r\n", "é😀", " ", "\uFEFF", ";", "="];
    let seed = 1;
    const int = (n: number) => (
      (seed = (Math.imul(seed, 1103515245) + 12345) >>> 0),
      (seed >>> 8) % n
    );
    for (let i = 0; i < 2_000; i++) {
      const rows = Array.from({ length: 1 + int(4) }, () =>
        Array.from({ length: 1 + int(3) }, () =>
          Array.from({ length: int(4) }, () => parts[int(parts.length)]).join(""),
        ),
      );
      if (rows[0]![0]!.startsWith("\uFEFF")) continue; // that is a mark at the start of a file
      expect(expectOk(Csv.parse(expectOk(Csv.stringify(rows)))), JSON.stringify(rows)).toEqual(
        rows,
      );
    }
  });

  it("limits the length of a row", () => {
    expectError(Csv.parse(`"${"x".repeat(200)}`, { maxRow: 100 }), "CsvError");
    expectError(Csv.parse(",".repeat(200), { maxRow: 100 }), "CsvError");
    expect(expectOk(Csv.parse("x,y\n".repeat(200), { maxRow: 100 }))).toHaveLength(200);
  });

  it("fails to read and write with an impossible definition, and does not throw", async () => {
    for (const delimiter of ["", '"', "ab"]) {
      expect(expectError(Csv.parse("a", { delimiter }), "CsvError").line).toBe(0);
      expectError(Csv.stringify([["a"]], { delimiter }), "NotWritable");
    }
    const tables: Csv.Table<any>[] = [
      Csv.table([]),
      Csv.table(["a", "a"]),
      Csv.table({ b: "B", 1: "One" }),
      Csv.table(["a"], { delimiter: "ab" }),
    ];
    for (const table of tables) {
      expectError(table.encode([]), "NotWritable");
      expectError(table.decode("a"), "CsvError");
      await expectError(table.write([]).toArray(), "NotWritable");
      await expectError(table.read([Utf8.encode("a")]).toArray(), "CsvError");
    }
  });

  it("is a failure of the stream when a row cannot be written", async () => {
    await expectError(Pair.write([{ a: "1" } as never]).toArray(), "NotWritable");
  });
});

describe("streams", () => {
  const text = '\uFEFFOrder,Customer name\r\n1,"Ñandú ""x""\r\n😀"\r\n\r\n2,b\r\n3,"c"';
  const expected = [
    { id: "1", customer: 'Ñandú "x"\r\n😀' },
    { id: "2", customer: "b" },
    { id: "3", customer: "c" },
  ];

  it("reads the same rows however the bytes are cut", async () => {
    for (let size = 1; size <= Utf8.encode(text).length; size++) {
      expect(await all(Orders.read(pieces(text, size))), `size ${size}`).toEqual(
        expected.map((row) => ({ ...row, note: undefined })),
      );
    }
    expect(expectOk(Orders.decode(text))).toEqual(
      expected.map((row) => ({ ...row, note: undefined })),
    );
  });

  it("gives the rows before a problem, however the bytes are cut", async () => {
    for (const size of [1, 7, 1000]) {
      const seen: string[] = [];
      const bad = Pair.read(pieces("a,b\n1,2\n3,4\n5\n6,7", size)).forEach((row) => {
        seen.push(row.a);
      });
      expect((await expectError(bad, "CsvError")).line).toBe(4);
      expect(seen).toEqual(["1", "3"]);
    }
    await expectError(Orders.read(null).toArray(), "CsvError");
    await expectError(Orders.read([Uint8Array.of(0xff)]).toArray(), "Utf8Error");
  });

  it("keeps the errors of the source", async () => {
    class Dropped extends TaggedError("Dropped") {}
    async function* broken() {
      yield Utf8.encode("a,b\n1,2\n");
      throw new Error("reset");
    }
    const rows = Pair.read(Stream.from(broken(), () => Dropped.make()));
    expectTypeOf(rows).toEqualTypeOf<
      Stream<{ a: string; b: string }, Dropped | Csv.CsvError | Utf8.Utf8Error>
    >();
    await expectError(rows.toArray(), "Dropped");
    const written = Pair.write(
      Stream.from([{ a: "1", b: "2" }]).map((row) => (row.a ? Dropped.fail() : Result.ok(row))),
    );
    expectTypeOf(written).toEqualTypeOf<Stream<Uint8Array<ArrayBuffer>, Dropped | NotWritable>>();
    await expectError(written.toArray(), "Dropped");
  });

  it("writes a response, and can be read twice", async () => {
    const rows = [
      { a: "1", b: "é,x" },
      { a: "2", b: "" },
    ];
    const stream = Pair.write(rows);
    for (let i = 0; i < 2; i++)
      expect(await new Response(stream.toReadable()).text()).toBe('a,b\r\n1,"é,x"\r\n2,\r\n');
    expect(await all(Pair.read(new Response(stream.toReadable()).body))).toEqual(rows);
    expect(await all(Csv.table(["a"], { header: false }).write([]))).toEqual([]);
  });

  it("works with a schema, collecting every bad row", async () => {
    const Row = z.object({
      a: z.coerce.number(),
      b: z.string().min(1),
    });
    const { values, errors } = await expectOk(
      Pair.read(pieces("a,b\n1,x\nno,y\n3,", 4)).partitionResults((row) => Schema.parse(Row, row)),
    );
    expect(values).toEqual([{ a: 1, b: "x" }]);
    expect(errors.map((error) => error.issues[0]!.path)).toEqual([["a"], ["b"]]);
  });
});

function checkTypes() {
  // @ts-expect-error customer is missing
  expectOk(Orders.encode([{ id: "1" }]));
  // @ts-expect-error misspelled
  expectOk(Orders.encode([{ id: "1", custmer: "x", customer: "x" }]));
  // @ts-expect-error cells are text
  expectOk(Orders.encode([{ id: 1, customer: "x" }]));
}
