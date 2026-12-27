import { describe, expect, expectTypeOf, it } from "vite-plus/test";
import { Result, Service, TaggedError, type AsyncResult } from "cerojs";
import { expectError, expectOk } from "cerojs/testing";

class Missing extends TaggedError("Missing")<{ id: number }> {}

class Users extends Service<{
  lookup: (id: number) => Result<string, Missing>;
  prefix: string;
}> {
  private label(name: string) {
    return this.deps.prefix + name;
  }

  find(id: number) {
    return this.gen(function* () {
      return this.label(yield* this.deps.lookup(id));
    });
  }

  load(id: number) {
    return this.gen(async function* () {
      await Promise.resolve();
      return yield* this.find(id);
    });
  }
}

const lookup = (id: number) => (id === 1 ? Result.ok("Ada") : Missing.fail({ id }));

describe("Service", () => {
  it("makes the subclass, and each one uses its own dependencies", async () => {
    const hello = Users.make({ lookup, prefix: "Hello " });
    const hi = Users.make({ lookup, prefix: "Hi " });
    expectTypeOf(hello).toEqualTypeOf<Users>();
    expect(hello).toBeInstanceOf(Users);
    expect(expectOk(hello.find(1))).toBe("Hello Ada");
    expect(expectOk(await hi.load(1))).toBe("Hi Ada");
  });

  it("stops at the first failure, and infers its type", async () => {
    const users = Users.make({ lookup, prefix: "" });
    expectTypeOf(users.find(2)).toEqualTypeOf<Result<string, Missing>>();
    expectTypeOf(users.load(2)).toEqualTypeOf<AsyncResult<string, Missing>>();
    expect(expectError(users.find(2), "Missing").id).toBe(2);
    expect(expectError(await users.load(2), "Missing").id).toBe(2);
  });

  it("does not turn a bug into a failure", async () => {
    const bug = new Error("bug");
    const users = Users.make({
      lookup: () => {
        throw bug;
      },
      prefix: "",
    });
    expect(() => users.find(1)).toThrow(bug);
    await expect(users.load(1)).rejects.toBe(bug);
  });

  it("does not compile without a dependency, or when used from outside", () => {
    const users = Users.make({ lookup, prefix: "" });
    // @ts-expect-error lookup is missing
    void (() => Users.make({ prefix: "" }));
    // @ts-expect-error deps is protected
    void (() => users.deps);
    // @ts-expect-error gen is protected
    void (() => users.gen);
  });
});
