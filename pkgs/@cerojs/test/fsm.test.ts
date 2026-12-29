import { describe, expect, expectTypeOf, it, vi } from "vite-plus/test";
import {
  Panic,
  Result,
  TaggedClass,
  TaggedError,
  type AsyncResult,
  type UnknownVariant,
} from "cerojs";
import { Fsm, Ref } from "cerojs/state";
import { expectError, expectOk } from "cerojs/testing";

class Pending extends TaggedClass("Pending")<{ total: number }> {}
class Paid extends TaggedClass("Paid")<{ total: number; reference: string }> {
  get label() {
    return `${this.reference}: ${this.total}`;
  }
}
class Expired extends TaggedClass("Expired") {}
type Checkout = Pending | Paid | Expired;

class AmountMismatch extends TaggedError("AmountMismatch")<{ expected: number; actual: number }> {}
class PaymentConflict extends TaggedError("PaymentConflict")<{ reference: string }> {}

type Payment = { amount: number; reference: string };

const checkout = Fsm.define([Pending, Paid, Expired], {
  Pending: {
    confirm: ({ total }, { amount, reference }: Payment) =>
      amount === total
        ? Paid.make({ total, reference })
        : AmountMismatch.fail({ expected: total, actual: amount }),
    expire: Expired,
  },
  Paid: {
    confirm: (paid, { amount, reference }: Payment) =>
      amount === paid.total && reference === paid.reference
        ? paid
        : PaymentConflict.fail({ reference }),
  },
});

const pending = Pending.make({ total: 500 });
const payment = { amount: 500, reference: "r1" };

describe("next", () => {
  it("gives the next state and leaves the one it got", () => {
    const paid = expectOk(checkout.next(pending, "confirm", payment));
    expect(paid).toStrictEqual(Paid.make({ total: 500, reference: "r1" }));
    expect(pending).toStrictEqual(Pending.make({ total: 500 }));
    expect(
      checkout.next(pending, "expire").match({
        Ok: (state) => state._tag,
        TransitionError: () => "no",
        UnknownVariant: () => "no",
      }),
    ).toBe("Expired");
  });

  it("fails for a move that is not in the table, also one with the name of an object method", () => {
    const error = expectError(checkout.next(Expired.make(), "confirm", payment), "TransitionError");
    expect(error).toMatchObject({
      from: "Expired",
      event: "confirm",
      message: "Expired has no move for confirm",
    });
    expectError(checkout.next(pending, "toString" as "expire"), "TransitionError");
    const machine = Fsm.define([Pending, Expired], {
      Pending: { go: Expired, run: () => Expired.make() },
    });
    expectError(machine.next(pending, "run" as "go"), "TransitionError");
  });

  it("passes on the failure of a move", () => {
    expect(
      expectError(checkout.next(pending, "confirm", { ...payment, amount: 1 }), "AmountMismatch"),
    ).toMatchObject({ expected: 500, actual: 1 });
    expectError(
      checkout.next(Paid.make({ total: 500, reference: "r0" }), "confirm", payment),
      "PaymentConflict",
    );
  });

  it("takes a move that returns Result.ok", () => {
    const machine = Fsm.define([Pending, Expired], {
      Pending: { go: () => Result.ok(Expired.make()) },
    });
    expect(expectOk(machine.next(pending, "go"))).toStrictEqual(Expired.make());
  });

  it("takes the plain data of a state, and fails for another one", () => {
    expect(
      expectOk(checkout.next({ _tag: "Pending", total: 500 }, "confirm", payment)),
    ).toStrictEqual(Paid.make({ total: 500, reference: "r1" }));
    expect(expectError(checkout.next({ _tag: "Gold" }, "expire"), "UnknownVariant").tag).toBe(
      "Gold",
    );
    expectError(checkout.next(undefined, "expire"), "UnknownVariant");
  });
});

it("infers the states, and the failures of each event", () => {
  const confirmed = checkout.next(pending, "confirm", payment);
  expectTypeOf(confirmed).toEqualTypeOf<
    Result<Checkout, Fsm.TransitionError | UnknownVariant | AmountMismatch | PaymentConflict>
  >();
  const expired = checkout.next(pending, "expire");
  expectTypeOf(expired).toEqualTypeOf<Result<Checkout, Fsm.TransitionError | UnknownVariant>>();
});

it("can only fail to read and write a store that is not a Ref", () => {
  const ref = checkout.bind(Ref.make<Checkout>(pending));
  expectTypeOf(ref.send("expire")).toEqualTypeOf<Result<Checkout, Fsm.TransitionError>>();
  expectTypeOf(ref.resume()).toEqualTypeOf<Result<void, never>>();
  // Also when the storage was told what it holds, since nothing checked it.
  const store = checkout.bind({ get: () => pending as Checkout, set: () => {} });
  expectTypeOf(store.send("expire")).toEqualTypeOf<
    Result<Checkout, Fsm.TransitionError | UnknownVariant | Fsm.StoreError>
  >();
  expectTypeOf(store.resume()).toEqualTypeOf<Result<void, UnknownVariant | Fsm.StoreError>>();
  expectTypeOf(store.settled()).toEqualTypeOf<AsyncResult<void, Fsm.RunFailed | Fsm.StoreError>>();
  expectTypeOf(ref.settled()).toEqualTypeOf<AsyncResult<void, Fsm.RunFailed>>();
});

it("does not compile with a wrong table, payload or store", () => {
  const { define } = Fsm;
  void (() => {
    // @ts-expect-error there is no Gold
    define([Pending], { Gold: {} });
    // @ts-expect-error a row has moves, not objects
    define([Pending], { Pending: { on: { expire: () => pending } } });
    // @ts-expect-error run leads to a state of another machine
    define([Pending], { Pending: { run: async () => Expired.make() } });
    define([Pending], {
      // @ts-expect-error a failure of run has to lead to a state
      Pending: { run: () => AmountMismatch.fail({ expected: 1, actual: 2 }) },
    });
    // @ts-expect-error every state cannot have the same run
    define([Pending], { "*": { run: () => pending } });
    // @ts-expect-error Paid is not a state of this machine
    define([Pending], { Pending: { expire: () => Paid.make({ total: 1, reference: "" }) } });
    // @ts-expect-error Paid needs data, so the class is not enough
    define([Pending, Paid], { Pending: { expire: Paid } });
    // @ts-expect-error Expired is not a state of this machine
    define([Pending], { Pending: { expire: Expired } });
    // @ts-expect-error a move is not async
    define([Pending], { Pending: { expire: async () => pending } });
    // @ts-expect-error a move gives a state
    define([Pending], { Pending: { expire: () => {} } });
    // @ts-expect-error the payload needs a type
    define([Pending], { Pending: { add: (_, more) => Pending.make({ total: more.total }) } });
    // @ts-expect-error run is not an event
    define([Pending], { Pending: { go: () => pending, run: () => {} } }).next(pending, "run");
    // @ts-expect-error the payload is missing
    checkout.next(pending, "confirm");
    // @ts-expect-error expire takes none
    checkout.next(pending, "expire", 1);
    // @ts-expect-error there is no such event
    checkout.next(pending, "refund");
    // @ts-expect-error a Ref of one state cannot hold the others
    checkout.bind(Ref.make(pending));
  });
});

it("asks for a payload that fits every move of the event", () => {
  const machine = Fsm.define([Pending, Paid, Expired], {
    Pending: {
      go: (state, { a }: { a: number }) => (a ? state : Expired.make()),
      flag: (state, on: boolean) => (on ? state : Expired.make()),
      maybe: (state, reason?: string) => (reason ? state : Expired.make()),
    },
    Paid: { go: (state, { b }: { b: string }) => (b ? state : Expired.make()), flag: Expired },
  });
  expect(expectOk(machine.next(pending, "go", { a: 1, b: "" }))).toBe(pending);
  expect(expectOk(machine.next(pending, "flag", true))).toBe(pending);
  expect(expectOk(machine.next(pending, "maybe"))).toStrictEqual(Expired.make());
  // @ts-expect-error Paid needs b
  machine.next(pending, "go", { a: 1 });
});

describe("*", () => {
  class On extends TaggedClass("On") {}
  class Off extends TaggedClass("Off") {}
  class Broken extends TaggedClass("Broken")<{ reason: string }> {}
  class Stuck extends TaggedError("Stuck") {}
  const light = Fsm.define([On, Off, Broken], {
    On: { toggle: Off },
    Off: { toggle: On },
    Broken: { fail: (broken) => broken },
    "*": {
      fail: (state, reason: string) => {
        expectTypeOf(state).toEqualTypeOf<On | Off | Broken>();
        return reason ? Broken.make({ reason }) : Stuck.fail();
      },
    },
  });

  it("works from every state without a move of its own", () => {
    const broken = Broken.make({ reason: "smoke" });
    for (const state of [On.make(), Off.make()])
      expect(expectOk(light.next(state, "fail", "smoke"))).toStrictEqual(broken);
    expect(expectOk(light.next(broken, "fail", "fire"))).toBe(broken);
    expectError(light.next(broken, "toggle"), "TransitionError");
    const failed = light.next(On.make(), "fail", "");
    expectError(failed, "Stuck");
    expectTypeOf(failed).toEqualTypeOf<
      Result<On | Off | Broken, Fsm.TransitionError | UnknownVariant | Stuck>
    >();
  });
});

describe("bind", () => {
  it("moves a Ref and tells who listens", () => {
    const state = Ref.make<Checkout>(pending);
    const seen: string[] = [];
    state.subscribe(({ _tag }) => seen.push(_tag));
    const live = checkout.bind(state);
    expect(expectOk(live.send("confirm", payment))).toBe(state.get());
    expectError(live.send("expire"), "TransitionError");
    expect(seen).toEqual(["Pending", "Paid"]);
  });

  it("reads the plain data of a store, and writes nothing when it stays", () => {
    const saved = { ...Paid.make({ total: 500, reference: "r1" }) };
    const set = vi.fn();
    const live = checkout.bind({ get: () => saved, set });
    expect(expectOk(live.send("confirm", payment))).toBeInstanceOf(Paid);
    expect(set).not.toHaveBeenCalled();
    expectError(checkout.bind({ get: () => undefined, set }).send("expire"), "UnknownVariant");
    expectError(
      checkout.bind({ get: () => ({ _tag: "Gold" }), set }).send("expire"),
      "UnknownVariant",
    );
    expect(set).not.toHaveBeenCalled();
  });

  it("deletes the state only when asked, and only from a store that can", () => {
    let state: unknown = pending;
    const live = checkout.bind({
      get: () => state,
      set: (next) => {
        state = next;
      },
      delete: () => {
        state = undefined;
      },
    });
    expectOk(live.send("expire"));
    expect(state).toStrictEqual(Expired.make());
    expectOk(live.delete());
    expect(state).toBeUndefined();
    expectError(live.send("expire"), "UnknownVariant");
    // @ts-expect-error a Ref has no delete
    expect(checkout.bind(Ref.make<Checkout>(pending)).delete).toBeUndefined();
  });

  it("writes only a new state", () => {
    let state: Checkout = pending;
    const set = vi.fn((next: Checkout) => {
      state = next;
    });
    const live = checkout.bind({ get: () => state, set });
    expectError(live.send("confirm", { ...payment, amount: 1 }), "AmountMismatch");
    expect(set).not.toHaveBeenCalled();
    expectOk(live.send("confirm", payment));
    expectOk(live.send("confirm", payment));
    expect(set).toHaveBeenCalledTimes(1);
  });
});

describe("from", () => {
  it("makes the state again from plain data", () => {
    const state = expectOk(
      checkout.from(structuredClone({ ...Paid.make({ total: 500, reference: "r1" }) })),
    );
    expectTypeOf(state).toEqualTypeOf<Checkout>();
    expect(state.match({ Pending: () => "", Paid: (paid) => paid.label, Expired: () => "" })).toBe(
      "r1: 500",
    );
    expect(expectOk(checkout.from(pending))).toBe(pending);
  });

  it("fails for data without a state of the machine", () => {
    for (const data of [undefined, null, "Paid", {}, { _tag: 1 }]) {
      expect(expectError(checkout.from(data), "UnknownVariant")).toMatchObject({
        tag: undefined,
        message: "The data has no _tag",
      });
    }
    expect(
      expectError(checkout.from({ _tag: "Expired", match: 1 }), "UnknownVariant"),
    ).toMatchObject({ tag: "Expired", cause: expect.any(TypeError) });
    expect(expectError(checkout.from({ _tag: "Gold" }), "UnknownVariant")).toMatchObject({
      tag: "Gold",
      message: "There is no variant Gold",
    });
  });
});

describe("run", () => {
  class Idle extends TaggedClass("Idle") {}
  class Loading extends TaggedClass("Loading")<{ file: string; attempt: number; at?: Date }> {}
  class Done extends TaggedClass("Done")<{ url: string }> {}
  class Failed extends TaggedClass("Failed") {}
  type State = Idle | Loading | Done | Failed;
  type Deps = { load(file: string, signal: AbortSignal): Promise<string>; done(url: string): void };

  const upload = ({ load, done }: Deps) =>
    Fsm.define([Idle, Loading, Done, Failed], {
      Idle: { start: (_, file: string) => Loading.make({ file, attempt: 1, at: new Date(0) }) },
      Loading: {
        touch: (loading) => loading,
        run: async ({ file, attempt }, signal) => {
          expectTypeOf(attempt).toEqualTypeOf<number>();
          expectTypeOf(signal).toEqualTypeOf<AbortSignal>();
          const url = await load(file, signal);
          if (url) return Done.make({ url });
          return attempt < 3 ? Loading.make({ file, attempt: attempt + 1 }) : Failed.make();
        },
      },
      Done: { run: ({ url }) => done(url) },
      "*": { cancel: Idle },
    });

  /** An upload whose loads end when the test says so. */
  function setup(state = Ref.make<State>(Idle.make())) {
    const loads: { end(url: string): void; fail(error: Error): void; signal: AbortSignal }[] = [];
    const done = vi.fn();
    const deps: Deps = {
      load: (_, signal) =>
        new Promise((end, fail) => {
          loads.push({ end, fail, signal });
        }),
      done,
    };
    return { state, loads, done, deps, live: upload(deps).bind(state) };
  }

  it("starts after the move is saved, and goes on to the state it leads to", async () => {
    const { state, loads, done, live } = setup();
    expect(expectOk(live.send("start", "a"))).toBe(state.get());
    expect(loads).toHaveLength(1);
    loads[0]!.end("/a");
    expectOk(await live.settled());
    expect(state.get()).toStrictEqual(Done.make({ url: "/a" }));
    expect(done).toHaveBeenCalledExactlyOnceWith("/a");
  });

  it("runs again for a new state of the same class, not for the same state", async () => {
    const { state, live, deps } = setup();
    const load = vi.fn(async () => "");
    const other = upload({ ...deps, load }).bind(state);
    expectOk(other.send("start", "a"));
    expectOk(other.send("touch"));
    expect(load).toHaveBeenCalledTimes(1);
    expectOk(await other.settled());
    expect(load).toHaveBeenCalledTimes(3);
    expect(state.get()).toStrictEqual(Failed.make());
    expectOk(await live.settled());
  });

  it("aborts and drops the result when an event comes first", async () => {
    const { state, loads, live } = setup();
    live.send("start", "a");
    live.send("cancel");
    expect(loads[0]!.signal.aborted).toBe(true);
    expectOk(await live.settled()); // does not wait for the load that never ends
    live.send("start", "b");
    loads[0]!.end("/a");
    await new Promise((resolve) => setTimeout(resolve));
    expect(state.get()).toMatchObject({ _tag: "Loading", file: "b" });
    loads[1]!.end("/b");
    expectOk(await live.settled());
    expect(state.get()).toStrictEqual(Done.make({ url: "/b" }));
  });

  it("ignores what an aborted run throws", async () => {
    const { state, loads, live } = setup();
    live.send("start", "a");
    live.send("cancel");
    loads[0]!.fail(new Error("aborted"));
    expectOk(await live.settled());
    expect(state.get()).toStrictEqual(Idle.make());
  });

  it("drops the result when something else wrote to the store", async () => {
    const { state, loads, live } = setup();
    live.send("start", "a");
    state.set(Idle.make());
    loads[0]!.end("/a");
    expectOk(await live.settled());
    expect(state.get()).toStrictEqual(Idle.make());
  });

  it("works on a store that turns the state into text", async () => {
    let text = JSON.stringify(Idle.make());
    const { loads, deps } = setup();
    const store = {
      get: () => JSON.parse(text),
      set: (state: State) => {
        text = JSON.stringify(state);
      },
      delete: () => {
        text = "null";
      },
    };
    const live = upload(deps).bind(store);
    live.send("start", "a");
    loads[0]!.end("/a");
    expectOk(await live.settled());
    expect(JSON.parse(text)).toEqual({ _tag: "Done", url: "/a" });
    live.send("cancel");
    live.send("start", "b");
    expectOk(live.delete());
    loads[1]!.end("/b");
    expectOk(await live.settled());
    expect(text).toBe("null");
  });

  it("tells what a run threw, keeps the state, and can resume", async () => {
    const { state, loads, live } = setup();
    live.send("start", "a");
    loads[0]!.fail(new Error("bug"));
    expect(expectError(await live.settled(), "RunFailed").cause).toMatchObject({ message: "bug" });
    expect(state.get()._tag).toBe("Loading");
    live.resume();
    live.resume(); // busy
    expect(loads).toHaveLength(2);
    loads[1]!.end("/a");
    expectOk(await live.settled());
    expect(state.get()._tag).toBe("Done");
  });

  it("starts nothing on bind, only on resume", async () => {
    const { loads, live } = setup(Ref.make<State>(Loading.make({ file: "a", attempt: 1 })));
    expect(loads).toHaveLength(0);
    live.resume();
    expect(loads).toHaveLength(1);
  });

  it("starts only the last state when a listener moves it again", () => {
    const { state, loads, live } = setup();
    state.subscribe(({ _tag }) => {
      if (_tag === "Loading") live.send("cancel");
    });
    live.send("start", "a");
    expect(loads).toHaveLength(0);
    expect(state.get()).toStrictEqual(Idle.make());
  });

  it("does one step without a store", async () => {
    const { deps } = setup();
    const loading = expectOk(upload(deps).next(Idle.make(), "start", "a"));
    const after = expectOk(await upload({ ...deps, load: async () => "/a" }).run(loading));
    expectTypeOf(after).toEqualTypeOf<State>();
    expect(after).toStrictEqual(Done.make({ url: "/a" }));
    const idle = Idle.make();
    expect(expectOk(await upload(deps).run(idle))).toBe(idle);
    expect(
      expectOk(await upload({ ...deps, load: async () => "/b" }).run({ ...loading })),
    ).toStrictEqual(Done.make({ url: "/b" }));
    expectError(await upload(deps).run({ _tag: "Gold" }), "UnknownVariant");
  });

  it("goes on when an event is refused", async () => {
    const { state, loads, live } = setup();
    live.send("start", "a");
    expectError(live.send("start", "b"), "TransitionError");
    expect(loads[0]!.signal.aborted).toBe(false);
    loads[0]!.end("/a");
    expectOk(await live.settled());
    expect(state.get()).toStrictEqual(Done.make({ url: "/a" }));
  });

  it("settles at once when nothing runs, and for everyone who waits", async () => {
    const { state, loads, live } = setup();
    expectOk(await live.settled());
    live.resume(); // Idle has no run
    expectOk(await live.settled());
    live.send("start", "a");
    const waiting = [live.settled(), live.settled()].map((settled) =>
      settled.then(() => state.get()._tag),
    );
    loads[0]!.end("/a");
    expect(await Promise.all(waiting)).toEqual(["Done", "Done"]);
  });

  it("forgets a failure after the next run", async () => {
    const { loads, live } = setup();
    live.send("start", "a");
    loads[0]!.fail(new Error("bug"));
    expect(expectError(await live.settled(), "RunFailed").cause).toMatchObject({ message: "bug" });
    live.send("cancel");
    live.send("start", "b");
    loads[1]!.end("/b");
    expectOk(await live.settled());
  });

  it("saves one result when two machines run the same state", async () => {
    const { state, loads, done, deps, live } = setup(
      Ref.make<State>(Loading.make({ file: "a", attempt: 1 })),
    );
    const other = upload(deps).bind(state);
    live.resume();
    other.resume();
    loads[1]!.end("/second");
    expectOk(await other.settled());
    loads[0]!.end("/first");
    expectOk(await live.settled());
    expect(state.get()).toStrictEqual(Done.make({ url: "/second" }));
    expect(done).toHaveBeenCalledExactlyOnceWith("/second");
  });

  it("keeps two stores of one machine apart", async () => {
    const [a, b] = [setup(), setup()];
    a.live.send("start", "a");
    b.live.send("start", "b");
    a.live.send("cancel");
    expect(b.loads[0]!.signal.aborted).toBe(false);
    b.loads[0]!.end("/b");
    expectOk(await b.live.settled());
    expect([a.state.get()._tag, b.state.get()._tag]).toEqual(["Idle", "Done"]);
  });

  it("fails on resume after delete", () => {
    const { deps } = setup();
    let saved: unknown = Idle.make();
    const live = upload(deps).bind({
      get: () => saved,
      set: (state) => {
        saved = state;
      },
      delete: () => {
        saved = undefined;
      },
    });
    expectOk(live.delete());
    expectError(live.resume(), "UnknownVariant");
  });

  it("starts the run when a listener of the Ref throws, since the state is saved", async () => {
    const { state, loads, live } = setup();
    state.subscribe(({ _tag }) => {
      if (_tag === "Loading") throw new Error("listener");
    });
    expect(() => live.send("start", "a")).toThrow("listener");
    expect(loads).toHaveLength(1);
    loads[0]!.end("/a");
    expectOk(await live.settled());
    expect(state.get()._tag).toBe("Done");
  });

  it("goes on with the old run when the store cannot save", async () => {
    const { loads, deps } = setup();
    let saved: State = Idle.make();
    let full = false;
    const live = upload(deps).bind({
      get: () => saved,
      set: (state) => {
        if (full) throw new Error("full");
        saved = state;
      },
    });
    live.send("start", "a");
    full = true;
    expect(expectError(live.send("cancel"), "StoreError")).toMatchObject({
      operation: "set",
      cause: { message: "full" },
    });
    expect(loads[0]!.signal.aborted).toBe(false);
    full = false;
    loads[0]!.end("/a");
    expectOk(await live.settled());
    expect(saved).toStrictEqual(Done.make({ url: "/a" }));
  });

  it("fails when the store throws, and can go on once it works", async () => {
    const { loads, deps } = setup();
    let saved: State = Loading.make({ file: "a", attempt: 1 });
    let broken: string | undefined = "get";
    const use = (operation: string) => {
      if (broken === operation) throw new Error(operation);
    };
    const live = upload(deps).bind({
      get: () => {
        use("get");
        return saved;
      },
      set: (state) => {
        use("set");
        saved = state;
      },
      delete: () => use("delete"),
    });
    for (const result of [live.send("cancel"), live.resume()])
      expect(expectError(result, "StoreError").operation).toBe("get");
    broken = undefined;
    expectOk(live.resume());

    broken = "delete";
    expect(expectError(live.delete(), "StoreError").operation).toBe("delete");
    expect(loads[0]!.signal.aborted).toBe(false);

    broken = "set";
    loads[0]!.end("/a");
    expect(expectError(await live.settled(), "StoreError").operation).toBe("set");
    expect(saved._tag).toBe("Loading");
    broken = undefined;
    expectOk(live.resume());
    loads[1]!.end("/a");
    expectOk(await live.settled());
    expect(saved).toStrictEqual(Done.make({ url: "/a" }));
  });

  it("is a RunFailed whatever the run throws", async () => {
    const { state, loads, live } = setup();
    live.send("start", "a");
    const cause = new Panic("bug", undefined);
    loads[0]!.fail(cause);
    expect(expectError(await live.settled(), "RunFailed").cause).toBe(cause);
    expect(state.get()._tag).toBe("Loading");
  });

  it("takes a run that is not async, and one that gives back its own state", async () => {
    class First extends TaggedClass("First") {}
    class Last extends TaggedClass("Last") {}
    const last = vi.fn((state: Last) => state);
    const machine = Fsm.define([First, Last], {
      First: { run: () => Last.make() },
      Last: { run: last },
    });
    const state = Ref.make<First | Last>(First.make());
    const live = machine.bind(state);
    live.resume();
    expectOk(await live.settled());
    expect(state.get()).toStrictEqual(Last.make());
    expect(last).toHaveBeenCalledTimes(1);
  });

  it("gives a throw that is not async to settled, not to send", async () => {
    const machine = Fsm.define([Idle, Failed], {
      Idle: { go: Failed },
      Failed: {
        run: () => {
          throw new Error("bug");
        },
      },
    });
    const live = machine.bind(Ref.make<Idle | Failed>(Idle.make()));
    expectOk(live.send("go"));
    expect(expectError(await live.settled(), "RunFailed").cause).toMatchObject({ message: "bug" });
    expect(expectError(await machine.run(Failed.make()), "RunFailed").cause).toMatchObject({
      message: "bug",
    });
  });

  it.each([
    ["the same data", { tags: ["x"], at: new Date(1), size: Number.NaN }, "Saved"],
    ["another item", { tags: ["y"], at: new Date(1), size: Number.NaN }, "Draft"],
    ["one item more", { tags: ["x", "y"], at: new Date(1), size: Number.NaN }, "Draft"],
    ["another date", { tags: ["x"], at: new Date(2), size: Number.NaN }, "Draft"],
    ["null for a list", { tags: null as never, at: new Date(1), size: Number.NaN }, "Draft"],
  ])(
    "saves the result only if the store still has the same data: %s",
    async (_, meta, expected) => {
      class Draft extends TaggedClass("Draft")<{
        meta: { tags: string[]; at: Date; size: number };
      }> {}
      class Saved extends TaggedClass("Saved") {}
      let end = () => {};
      const machine = Fsm.define([Draft, Saved], {
        Draft: {
          run: () =>
            new Promise<Saved>((resolve) => {
              end = () => resolve(Saved.make());
            }),
        },
      });
      let saved: unknown = {
        _tag: "Draft",
        meta: { tags: ["x"], at: new Date(1), size: Number.NaN },
      };
      const live = machine.bind({
        get: () => structuredClone(saved),
        set: (state) => {
          saved = { ...state };
        },
      });
      live.resume();
      saved = { _tag: "Draft", meta };
      end();
      expectOk(await live.settled());
      expect(saved).toMatchObject({ _tag: expected });
    },
  );
});

describe("a scanner", () => {
  class Scanning extends TaggedClass("Scanning") {}
  class Checking extends TaggedClass("Checking")<{ qr: string }> {}
  class Verdict extends TaggedClass("Verdict")<{ code: string }> {}
  class CameraError extends TaggedClass("CameraError")<{ message: string }> {}
  type Scan = Scanning | Checking | Verdict | CameraError;
  type Deps = { checkIn(qr: string): Promise<string>; vibrate(accepted: boolean): void };

  const scanner = ({ checkIn, vibrate }: Deps) =>
    Fsm.define([Scanning, Checking, Verdict, CameraError], {
      Scanning: {
        codeDetected: (_, qr: string) =>
          qr ? Checking.make({ qr }) : Verdict.make({ code: "INVALID_QR" }),
      },
      Checking: {
        run: async ({ qr }) =>
          Verdict.make({ code: await checkIn(qr).catch(() => "NETWORK_ERROR") }),
      },
      Verdict: { run: ({ code }) => vibrate(code === "VALID"), dismissed: Scanning },
      CameraError: { dismissed: Scanning },
      "*": { cameraFailed: (_, message: string) => CameraError.make({ message }) },
    });

  function setup(checkIn: Deps["checkIn"]) {
    const state = Ref.make<Scan>(Scanning.make());
    const seen: string[] = [];
    state.subscribe(({ _tag }) => seen.push(_tag));
    const vibrate = vi.fn();
    return { state, seen, vibrate, scan: scanner({ checkIn, vibrate }).bind(state) };
  }

  it.each([
    ["qr", async () => "VALID", "VALID", ["Scanning", "Checking", "Verdict", "Scanning"]],
    [
      "qr",
      async () => {
        throw new Error("offline");
      },
      "NETWORK_ERROR",
      ["Scanning", "Checking", "Verdict", "Scanning"],
    ],
    ["", async () => "VALID", "INVALID_QR", ["Scanning", "Verdict", "Scanning"]],
  ])("shows a verdict for %j", async (qr, checkIn, code, path) => {
    const { state, seen, vibrate, scan } = setup(checkIn);
    scan.send("codeDetected", qr);
    expectOk(await scan.settled());
    expect(state.get()).toStrictEqual(Verdict.make({ code }));
    expect(vibrate).toHaveBeenCalledExactlyOnceWith(code === "VALID");
    scan.send("dismissed");
    expect(seen).toEqual(path);
  });

  it("checks one code at a time, and scans again after the camera failed", async () => {
    const answers: ((code: string) => void)[] = [];
    const { state, vibrate, scan } = setup(
      () =>
        new Promise((resolve) => {
          answers.push(resolve);
        }),
    );
    scan.send("codeDetected", "first");
    expectError(scan.send("codeDetected", "second"), "TransitionError");
    scan.send("cameraFailed", "unplugged");
    answers[0]!("VALID");
    expectOk(await scan.settled());
    expect(state.get()).toStrictEqual(CameraError.make({ message: "unplugged" }));
    expect(vibrate).not.toHaveBeenCalled();
    scan.send("dismissed");
    expectOk(scan.send("codeDetected", "third"));
    answers[1]!("ALREADY_CLAIMED");
    expectOk(await scan.settled());
    expect(state.get()).toStrictEqual(Verdict.make({ code: "ALREADY_CLAIMED" }));
  });
});
