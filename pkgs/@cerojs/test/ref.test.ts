import { expect, expectTypeOf, it, vi } from "vite-plus/test";
import { Ref } from "cerojs/state";

/** What a listener got, in order. */
function follow<A>(ref: Ref.ReadonlyRef<A>) {
  const seen: A[] = [];
  return { seen, stop: ref.subscribe((value) => seen.push(value)) };
}

it("tells the value now, and after each change until stopped", () => {
  const count = Ref.make(0);
  const { seen, stop } = follow(count);
  count.set(1);
  count.set(1);
  count.update((n) => n + 1);
  stop();
  stop();
  count.set(9);
  expect(seen).toEqual([0, 1, 2]);
  expect(count.get()).toBe(9);
  expectTypeOf(count).toEqualTypeOf<Ref.Ref<number>>();
});

it("compares with Object.is, or your own equals", () => {
  const nan = follow(Ref.make(Number.NaN));
  const ref = Ref.make(Number.NaN);
  const plain = follow(ref);
  ref.set(Number.NaN);
  expect([nan.seen.length, plain.seen.length]).toEqual([1, 1]);

  const point = Ref.make({ x: 1 });
  const custom = Ref.make({ x: 1 }, { equals: (a, b) => a.x === b.x });
  const [every, some] = [follow(point), follow(custom)];
  for (const target of [point, custom]) target.set({ x: 1 });
  expect([every.seen.length, some.seen.length]).toEqual([2, 1]);
});

it("map follows only its own part, and keeps the reference", () => {
  const user = Ref.make({ name: "Ada", tags: ["a"], visits: 1 });
  const transform = vi.fn((u: { tags: string[] }) => u.tags.map((tag) => tag.toUpperCase()));
  const tags = user.map(transform, { equals: (a, b) => a.join() === b.join() });
  const name = user.map((u) => u.name);
  const [tagLog, nameLog, lengthLog] = [
    follow(tags),
    follow(name),
    follow(name.map((n) => n.length)),
  ];
  const first = tags.get();
  user.update((u) => ({ ...u, visits: 2 }));
  expect(tags.get()).toBe(first);
  expect(transform).toHaveBeenCalledTimes(2); // once per value of the source, however often it is read
  user.update((u) => ({ ...u, name: "Bob" }));
  user.update((u) => ({ ...u, name: "Grace" }));
  expect(tagLog.seen).toEqual([["A"]]);
  expect(nameLog.seen).toEqual(["Ada", "Bob", "Grace"]);
  expect(lengthLog.seen).toEqual([3, 5]);
  expectTypeOf(name).toEqualTypeOf<Ref.ReadonlyRef<string>>();
  expect(name).not.toHaveProperty("set");
});

it("map is right without anyone listening", () => {
  const count = Ref.make(1);
  const double = count.map((n) => n * 2);
  count.set(5);
  expect(double.get()).toBe(10);
});

it("a listener that sets again: each one gets the last value once", () => {
  const ref = Ref.make(0);
  const before = follow(ref);
  ref.subscribe((n) => {
    if (n === 1) ref.set(2);
  });
  const after = follow(ref);
  ref.set(1);
  expect(before.seen).toEqual([0, 1, 2]);
  expect(after.seen).toEqual([0, 2]);
});

it("a listener stopped by another does not run, and the same one can subscribe twice", () => {
  const ref = Ref.make(0);
  let stop = () => {};
  ref.subscribe((n) => {
    if (n === 1) stop();
  });
  const listener = vi.fn();
  stop = ref.subscribe(listener);
  ref.subscribe(listener);
  ref.set(1);
  expect(listener.mock.calls).toEqual([[0], [0], [1]]);
});

it("a listener that throws does not stop the others, and its error comes out of set", () => {
  const ref = Ref.make(0);
  const cause = new Error("mine");
  ref.subscribe((n) => {
    if (n === 1) throw cause;
  });
  const other = follow(ref);
  expect(() => ref.set(1)).toThrow(cause);
  expect(other.seen).toEqual([0, 1]);
  expect(ref.get()).toBe(1);

  const failing = vi.fn(() => {
    throw cause;
  });
  expect(() => ref.subscribe(failing)).toThrow(cause);
  ref.set(2);
  expect(failing).toHaveBeenCalledOnce(); // it was never added
});
