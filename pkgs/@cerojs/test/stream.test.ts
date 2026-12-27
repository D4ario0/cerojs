import { describe, expect, expectTypeOf, it, vi } from "vite-plus/test";
import { AsyncResult, Result, TaggedError } from "cerojs";
import { Num } from "cerojs/utils";
import { Compression, Csv, Utf8, Zip } from "cerojs/encoding";
import { Stream, type InvalidCount, type ReadError } from "cerojs/stream";
import { expectError, expectOk } from "cerojs/testing";

class Dropped extends TaggedError("Dropped")<{ cause: unknown }> {}
class Bad extends TaggedError("Bad")<{ n: number }> {}

const wait = (ms: number) => new Promise<void>((resolve) => setTimeout(resolve, ms));
const values = <T>(stream: Stream<T, unknown>) =>
  expectOk(stream.toArray() as AsyncResult<T[], unknown>);

/** Counts what is read, and whether it was closed. */
function counter(length = Infinity) {
  const state = { read: 0, closed: false };
  async function* source() {
    try {
      while (state.read < length) yield ++state.read;
    } finally {
      state.closed = true;
    }
  }
  return { state, stream: Stream.from(source()) };
}

describe("from", () => {
  it("reads arrays, generators, ReadableStreams, streams and missing bodies", async () => {
    expect(await values(Stream.from([1, 2]))).toEqual([1, 2]);
    expect(await values(Stream.from(new Set(["a"]).values()))).toEqual(["a"]);
    expect(await values(Stream.from(counter(2).stream))).toEqual([1, 2]);
    expect(await values(Stream.from(null))).toEqual([]);
    expect(await values(Stream.from(new Response("hi").body).decodeText())).toEqual(["hi"]);
  });

  it("unwraps results, and ends at the first failure", async () => {
    const stream = Stream.from(["1", "x", "3"].map((text) => Num.parseInteger(text)));
    expectTypeOf(stream).toEqualTypeOf<Stream<number, Num.NumError>>();
    expectTypeOf(stream.toArray()).toEqualTypeOf<AsyncResult<number[], Num.NumError>>();
    expect((await expectError(stream.toArray(), "NumError")).input).toBe("x");
  });

  it("turns an exception of the source into a failure only when told how", async () => {
    async function* broken() {
      yield 1;
      throw new Error("reset");
    }
    const mapped = Stream.from(broken(), (cause) => Dropped.make({ cause }));
    expectTypeOf(mapped).toEqualTypeOf<Stream<number, Dropped>>();
    expect((await expectError(mapped.toArray(), "Dropped")).cause).toMatchObject({
      message: "reset",
    });
    await expect(Stream.from(broken()).toArray()).rejects.toThrow("reset");
  });

  /** A body whose connection is lost after the first piece. */
  const dropped = () => {
    let sent = false;
    return new ReadableStream<Uint8Array>({
      pull(controller) {
        if (sent) return controller.error(new TypeError("terminated"));
        sent = true;
        controller.enqueue(Utf8.encode("a,b\n1,2\n"));
      },
    });
  };

  it("a ReadableStream that breaks is a ReadError, wherever it is read", async () => {
    const error = await expectError(Stream.from(dropped()).toArray(), "ReadError");
    expect(error.cause).toMatchObject({ message: "terminated" });
    const locked = dropped();
    locked.getReader();
    for (const result of [
      Stream.from(locked).toArray(),
      Stream.from(dropped()).decodeText().lines().toArray(),
      Stream.merge(dropped(), dropped()).toArray(),
      Stream.from([1, 2, 3]).zip(dropped()).toArray(),
      Stream.from([1]).flatMap(dropped).toArray(),
      Csv.table(["a", "b"]).read(dropped()).toArray(),
      Compression.compressStream(dropped(), "gzip").toArray(),
      Compression.decompressStream(dropped(), "deflate-raw").toArray(),
    ] as AsyncResult<unknown, ReadError>[])
      expect((await result).match({ Ok: () => "Ok", ReadError: (e) => e._tag })).toBe("ReadError");
    const zip = Zip.write([{ path: "a.txt", content: dropped() }]).toArray();
    expect((await expectError(zip, "ZipError")).path).toBe("a.txt");
    const mine = Stream.from(dropped(), (cause) => Dropped.make({ cause }));
    await expectError(mine.toArray(), "Dropped");
  });

  it("only a ReadableStream adds a ReadError to the type", () => {
    const body = null as ReadableStream<Uint8Array> | null;
    expectTypeOf(Stream.from(body)).toEqualTypeOf<Stream<Uint8Array, ReadError>>();
    expectTypeOf(Stream.from(body, (cause) => Dropped.make({ cause }))).toEqualTypeOf<
      Stream<Uint8Array, Dropped>
    >();
    expectTypeOf(Stream.from([1])).toEqualTypeOf<Stream<number, never>>();
    expectTypeOf(Stream.from(null)).toEqualTypeOf<Stream<never, never>>();
    expectTypeOf(Stream.from(Stream.from(body))).toEqualTypeOf<Stream<Uint8Array, ReadError>>();
    expectTypeOf(Stream.merge([1], body)).toEqualTypeOf<Stream<number | Uint8Array, ReadError>>();
    expectTypeOf(Csv.table(["a"]).read(body)).toEqualTypeOf<
      Stream<{ a: string }, ReadError | Csv.CsvError | Utf8.Utf8Error>
    >();
    expectTypeOf(Compression.decompressStream(body, "gzip")).toEqualTypeOf<
      Stream<Uint8Array<ArrayBuffer>, ReadError | Compression.CompressionError>
    >();
  });

  it("does nothing until it is read", async () => {
    const { state, stream } = counter();
    const seen = vi.fn();
    const later = stream
      .map(seen)
      .filter(() => true)
      .take(2);
    await wait(1);
    expect(state.read).toBe(0);
    await later.toArray();
    expect(seen).toHaveBeenCalledTimes(2);
  });
});

describe("changing", () => {
  it("map takes values, results and promises of either", async () => {
    const stream = Stream.from([1, 2]).map(async (n, i) =>
      n > 5 ? Bad.fail({ n }) : Result.ok(`${i}:${n}`),
    );
    expectTypeOf(stream).toEqualTypeOf<Stream<string, Bad>>();
    expect(await values(stream)).toEqual(["0:1", "1:2"]);
    expect(await values(Stream.from([1, 2]).map((n) => n * 2))).toEqual([2, 4]);
  });

  it("filter, flatMap, tap, take, drop and chunks", async () => {
    const one = Stream.from([1, 2, 3, 4, 5]);
    expect(await values(one.filter(async (n) => n % 2 === 1))).toEqual([1, 3, 5]);
    expectTypeOf(Stream.from([1, "a"]).filter((v) => typeof v === "string")).toEqualTypeOf<
      Stream<string, never>
    >();
    expect(await values(Stream.from([1, 2]).flatMap((n) => [n, n]))).toEqual([1, 1, 2, 2]);
    expect(
      await values(Stream.from([1, 2]).flatMap((n) => Stream.from([n]).map((m) => m * 10))),
    ).toEqual([10, 20]);
    expect(await values(one.take(2))).toEqual([1, 2]);
    expect(await values(one.drop(3))).toEqual([4, 5]);
    expect(await values(one.chunks(2))).toEqual([[1, 2], [3, 4], [5]]);
    const seen: number[] = [];
    expect(
      await values(
        one.take(2).tap(async (n) => {
          await wait(1);
          seen.push(n);
        }),
      ),
    ).toEqual([1, 2]);
    expect(seen).toEqual([1, 2]);
  });

  it("a count that makes no sense ends the stream before it reads anything", async () => {
    for (const [make, count] of [
      [(s: Stream<number>) => s.chunks(0), 0],
      [(s: Stream<number>) => s.take(-1), -1],
      [(s: Stream<number>) => s.drop(1.5), 1.5],
      [(s: Stream<number>) => s.take(Number.NaN), Number.NaN],
      [(s: Stream<number>) => s.map((n) => n, { concurrency: 0 }), 0],
    ] as const) {
      const { state, stream } = counter();
      const bad: Stream<unknown, InvalidCount> = make(stream);
      expect((await expectError(bad.toArray(), "InvalidCount")).count).toBe(count);
      expect(state.read).toBe(0);
    }
  });

  it("only a count that is not a right literal adds a failure to the type", () => {
    const one = Stream.from([1]);
    const size: number = 2;
    expectTypeOf(one.chunks(100)).toEqualTypeOf<Stream<number[], never>>();
    expectTypeOf(one.take(0).drop(0)).toEqualTypeOf<Stream<number, never>>();
    expectTypeOf(one.map(String, { concurrency: 6 })).toEqualTypeOf<Stream<string, never>>();
    expectTypeOf(one.map(String, {})).toEqualTypeOf<Stream<string, never>>();
    expectTypeOf(one.chunks(size)).toEqualTypeOf<Stream<number[], InvalidCount>>();
    expectTypeOf(one.chunks(0)).toEqualTypeOf<Stream<number[], InvalidCount>>();
    expectTypeOf(one.take(size)).toEqualTypeOf<Stream<number, InvalidCount>>();
    expectTypeOf(one.take(1.5)).toEqualTypeOf<Stream<number, InvalidCount>>();
    expectTypeOf(one.drop(-1)).toEqualTypeOf<Stream<number, InvalidCount>>();
    expectTypeOf(one.map(String, { concurrency: size })).toEqualTypeOf<
      Stream<string, InvalidCount>
    >();
  });

  it("a failure anywhere ends the stream and closes the source", async () => {
    const steps: ((stream: Stream<number>) => Stream<unknown, Bad>)[] = [
      (s) => s.map((n) => (n === 3 ? Bad.fail({ n }) : Result.ok(n))),
      (s) => s.tap((n) => (n === 3 ? Bad.fail({ n }) : Result.ok())),
      (s) => s.flatMap((n) => [n === 3 ? (Bad.fail({ n }) as Result<number, Bad>) : Result.ok(n)]),
      (s) => s.map((n) => (n === 3 ? Bad.fail({ n }) : Result.ok(n)), { concurrency: 2 }),
    ];
    for (const step of steps) {
      const { state, stream } = counter();
      const error = await expectError(
        step(stream)
          .filter(() => true)
          .chunks(1)
          .toArray(),
        "Bad",
      );
      expect(error.n).toBe(3);
      expect(state.closed).toBe(true);
      expect(state.read).toBeLessThanOrEqual(4);
    }
  });

  it("does not catch what a callback throws, and still closes the source", async () => {
    const bug = new Error("bug");
    for (const concurrency of [1, 3]) {
      const { state, stream } = counter();
      await expect(
        stream
          .map(
            () => {
              throw bug;
            },
            { concurrency },
          )
          .toArray(),
      ).rejects.toBe(bug);
      expect(state.closed).toBe(true);
    }
  });

  it("take reads no more than it needs", async () => {
    const { state, stream } = counter();
    expect(await values(stream.take(3))).toEqual([1, 2, 3]);
    expect(state).toEqual({ read: 3, closed: true });
    const untouched = counter();
    expect(await values(untouched.stream.take(0))).toEqual([]);
    expect(untouched.state.read).toBe(0);
  });
});

describe("combining", () => {
  it("enumerate numbers what is left", async () => {
    const numbered = Stream.from(["a", "b", "c"])
      .filter((text) => text !== "b")
      .enumerate();
    expectTypeOf(numbered).toEqualTypeOf<Stream<[index: number, value: string], never>>();
    expect(await values(numbered)).toEqual([
      [0, "a"],
      [1, "c"],
    ]);
  });

  it("zip ends with the shorter source and closes both", async () => {
    const [left, right] = [counter(), counter(2)];
    const pairs = left.stream.zip(right.stream);
    expectTypeOf(pairs).toEqualTypeOf<Stream<[number, number], never>>();
    expect(await values(pairs)).toEqual([
      [1, 1],
      [2, 2],
    ]);
    expect([left.state.closed, right.state.closed]).toEqual([true, true]);
    const early = counter();
    expect(await values(Stream.from(["a"]).zip(early.stream))).toEqual([["a", 1]]);
    expect(early.state).toEqual({ read: 1, closed: true });
    const failing = Stream.from([1]).zip([Num.parseInteger("x")]);
    expectTypeOf(failing).toEqualTypeOf<Stream<[number, number], Num.NumError>>();
    await expectError(failing.toArray(), "NumError");
  });

  it("scan gives every step", async () => {
    const totals = Stream.from([1, 2, 3]).scan((total, n) => total + n, 0);
    expectTypeOf(totals).toEqualTypeOf<Stream<number, never>>();
    expect(await values(totals)).toEqual([1, 3, 6]);
    const failing = Stream.from([1, 2]).scan(
      (total, n) => (n === 2 ? Bad.fail({ n }) : Result.ok(total + n)),
      0,
    );
    await expectError(failing.toArray(), "Bad");
  });

  it("merge takes values as they arrive", async () => {
    async function* every(ms: number, ...labels: string[]) {
      for (const label of labels) {
        await wait(ms);
        yield label;
      }
    }
    const merged = Stream.merge(every(40, "slow"), every(5, "a", "b"), [1]);
    expectTypeOf(merged).toEqualTypeOf<Stream<string | number, never>>();
    expect(await values(merged)).toEqual([1, "a", "b", "slow"]);
    expect(await values(Stream.merge())).toEqual([]);
  });

  it("merge ends at the first failure, without waiting for an idle source", async () => {
    async function* idle() {
      await new Promise(() => {});
      yield 1;
    }
    const other = counter();
    const merged = Stream.merge(
      idle(),
      other.stream,
      Stream.from([1, 2]).map((n) => (n === 2 ? Bad.fail({ n }) : Result.ok(n))),
    );
    expectTypeOf(merged).toEqualTypeOf<Stream<number, Bad>>();
    await expectError(merged.toArray(), "Bad");
    await wait(1);
    expect(other.state.closed).toBe(true);
    expect(await values(Stream.merge(idle(), [7]).take(1))).toEqual([7]);
  });

  it("merge is fair: a busy source does not hold back the others", async () => {
    const first = await values(
      Stream.merge(
        counter().stream.map(() => "a"),
        counter().stream.map(() => "b"),
      ).take(20),
    );
    expect(first.filter((label) => label === "a").length).toBeGreaterThan(5);
    expect(first.filter((label) => label === "b").length).toBeGreaterThan(5);
  });
});

describe("map with concurrency", () => {
  it("keeps the order and never runs more than the limit", async () => {
    let running = 0;
    let most = 0;
    const result = await values(
      Stream.from([30, 5, 20, 1, 10]).map(
        async (ms) => {
          most = Math.max(most, ++running);
          await wait(ms);
          running--;
          return ms;
        },
        { concurrency: 3 },
      ),
    );
    expect(result).toEqual([30, 5, 20, 1, 10]);
    expect(most).toBe(3);
  });

  it("hands over a finished value while the source is still slow", async () => {
    async function* slow() {
      yield 1;
      await wait(200);
      yield 2;
    }
    const start = performance.now();
    expect(
      await expectOk(
        Stream.from(slow())
          .map(async (n) => n, { concurrency: 5 })
          [Symbol.asyncIterator]()
          .next()
          .then((next) => next.value!),
      ),
    ).toBe(1);
    expect(performance.now() - start).toBeLessThan(150);
  });

  it("delivers what came before a failure, and leaves no unhandled rejection", async () => {
    const seen: number[] = [];
    const stream = Stream.from([1, 2, 3, 4])
      .map(
        async (n) => {
          await wait(n === 2 ? 5 : 1);
          if (n === 4) throw new Error("late");
          return n === 2 ? Bad.fail({ n }) : Result.ok(n);
        },
        { concurrency: 4 },
      )
      .tap((n) => {
        seen.push(n);
      });
    await expectError(stream.toArray(), "Bad");
    expect(seen).toEqual([1]);
    await wait(5);
  });

  it("reports a failure without waiting for an idle source", async () => {
    async function* idle() {
      yield 1;
      await new Promise(() => {});
    }
    await expectError(
      Stream.from(idle())
        .map(async (n) => Bad.fail({ n }), { concurrency: 2 })
        .toArray(),
      "Bad",
    );
  });

  it("delivers the values read before the source fails", async () => {
    async function* broken() {
      yield 1;
      yield 2;
      throw new Error("reset");
    }
    const seen: number[] = [];
    const stream = Stream.from(broken(), (cause) => Dropped.make({ cause })).map(
      async (n) => {
        await wait(3);
        return n;
      },
      { concurrency: 5 },
    );
    await expectError(
      stream.forEach((n) => {
        seen.push(n);
      }),
      "Dropped",
    );
    expect(seen).toEqual([1, 2]);
  });
});

describe("text", () => {
  it("decodes characters cut between pieces, strictly", async () => {
    const bytes = Utf8.encode("\uFEFFañ😀b");
    expect(
      (await values(Stream.from([...bytes].map((byte) => Uint8Array.of(byte))).decodeText())).join(
        "",
      ),
    ).toBe("añ😀b");
    const cut = Stream.from([Utf8.encode("ok"), Utf8.encode("😀").slice(0, 2)]).decodeText();
    expectTypeOf(cut).toEqualTypeOf<Stream<string, Utf8.Utf8Error>>();
    await expectError(cut.toArray(), "Utf8Error");
    await expectError(
      Stream.from([Uint8Array.of(0xff)])
        .decodeText()
        .toArray(),
      "Utf8Error",
    );
  });

  it("splits lines the same way however the text is cut", async () => {
    const text = "a\nb\r\n\r\nc\rd\r\r\n\ne";
    const expected = ["a", "b", "", "c", "d", "", "", "e"];
    for (let size = 1; size <= text.length; size++) {
      const pieces = text.match(new RegExp(`[^]{1,${size}}`, "g"))!;
      expect(await values(Stream.from(pieces).lines()), `size ${size}`).toEqual(expected);
    }
    for (const [pieces, lines] of [
      [[], []],
      [["a\r"], ["a"]],
      [
        ["a\r", "", "\nb"],
        ["a", "b"],
      ],
      [["\r"], [""]],
      [
        ["ab", "c\nd", "ef\n"],
        ["abc", "def"],
      ],
    ] as const) {
      expect(await values(Stream.from(pieces as readonly string[]).lines())).toEqual(lines);
    }
  });

  it("reads a very long line in one go", async () => {
    const lines = await values(
      Stream.from(Array.from({ length: 20_000 }, () => "x".repeat(100))).lines(),
    );
    expect(lines.map((line) => line.length)).toEqual([2_000_000]);
  });
});

describe("reading", () => {
  it("forEach, reduce and first", async () => {
    const seen: number[] = [];
    const done = Stream.from([1, 2, 3]).forEach((n) => {
      seen.push(n);
      return n < 2 ? Result.ok() : Bad.fail({ n });
    });
    expectTypeOf(done).toEqualTypeOf<AsyncResult<void, Bad>>();
    await expectError(done, "Bad");
    expect(seen).toEqual([1, 2]);
    const total = Stream.from([1, 2, 3]).reduce((sum, n) => sum + n, 10);
    expectTypeOf(total).toEqualTypeOf<AsyncResult<number, never>>();
    expect(await expectOk(total)).toBe(16);
    const { state, stream } = counter();
    expect(await expectOk(stream.first())).toBe(1);
    expect(state).toEqual({ read: 1, closed: true });
    expect(await expectOk(Stream.from([]).first())).toBeUndefined();
  });

  it("partitionResults keeps both outcomes", async () => {
    const both = Stream.from(["1", "x", "3", ""]).partitionResults((text) =>
      Num.parseInteger(text),
    );
    expectTypeOf(both).toEqualTypeOf<
      AsyncResult<{ values: number[]; errors: Num.NumError[] }, never>
    >();
    const { values: numbers, errors } = await expectOk(both);
    expect(numbers).toEqual([1, 3]);
    expect(errors.map((e) => e.input)).toEqual(["x", ""]);
  });

  it("for await gives results, which Result.fn unwraps", async () => {
    const sum = Result.fn("sum")(async function* (texts: string[]) {
      let total = 0;
      for await (const result of Stream.from(texts).map((text) => Num.parseInteger(text)))
        total += yield* result;
      return total;
    });
    expectTypeOf(sum).returns.toEqualTypeOf<AsyncResult<number, Num.NumError>>();
    expect(await expectOk(sum(["1", "2"]))).toBe(3);
    await expectError(sum(["1", "x"]), "NumError");
  });

  it("stopping a for await closes the source", async () => {
    const { state, stream } = counter();
    for await (const _ of stream.map((n) => n, { concurrency: 2 })) break;
    expect(state.closed).toBe(true);
  });
});

describe("toReadable", () => {
  it("is a response body", async () => {
    const response = new Response(Stream.from(["a,b\n", "é\n"]).encodeText().toReadable());
    expect(await response.text()).toBe("a,b\né\n");
  });

  it("reads only on demand, and closes the source when cancelled", async () => {
    const { state, stream } = counter();
    const reader = stream.toReadable().getReader();
    await wait(1);
    expect(state.read).toBe(0);
    expect(await reader.read()).toEqual({ done: false, value: 1 });
    expect(state.read).toBe(1);
    await reader.cancel();
    expect(state.closed).toBe(true);
  });

  it("errors with the failure", async () => {
    const readable = Stream.from([1])
      .map((n) => Bad.fail({ n }))
      .toReadable();
    await expect(readable.getReader().read()).rejects.toMatchObject({ _tag: "Bad" });
  });

  it("cancels the ReadableStream it reads from", async () => {
    const cancel = vi.fn();
    const body = new ReadableStream<Uint8Array>({
      pull: (c) => c.enqueue(Utf8.encode("line\n")),
      cancel,
    });
    expect(await values(Stream.from(body).decodeText().lines().take(2))).toEqual(["line", "line"]);
    expect(cancel).toHaveBeenCalledOnce();
  });
});

function checkTypes() {
  // @ts-expect-error only text has lines
  Stream.from([1]).lines();
  // @ts-expect-error only bytes can be decoded
  Stream.from(["a"]).decodeText();
  // @ts-expect-error the total stays a number
  Stream.from([1]).reduce(() => "a", 0);
}
