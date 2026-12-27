import { expect, expectTypeOf, it, vi } from "vite-plus/test";
import * as v from "valibot";
import * as z from "zod";
import { AsyncResult, Result, Schema } from "cerojs";
import { expectError, expectOk } from "cerojs/testing";

function standard(
  validate: Schema.StandardSchemaV1["~standard"]["validate"],
): Schema.StandardSchemaV1 {
  return { "~standard": { version: 1, vendor: "test", validate } };
}

it("infers the transformed output, with SchemaError as the only failure", async () => {
  const length = z.string().transform((text) => text.length);
  expectTypeOf<Schema.InferInput<typeof length>>().toEqualTypeOf<string>();
  expectTypeOf<Schema.InferOutput<typeof length>>().toEqualTypeOf<number>();
  const result = Schema.parse(length, "hello");
  expectTypeOf(result).toEqualTypeOf<Result<number, Schema.SchemaError>>();
  expect(expectOk(result)).toBe(5);
  const pending = Schema.parseAsync(length, "hello");
  expectTypeOf(pending).toEqualTypeOf<AsyncResult<number, Schema.SchemaError>>();
  expect(await expectOk(pending)).toBe(5);
  expect(Schema.parse(length, 5).match({ Ok: () => "ok", SchemaError: (e) => e._tag })).toBe(
    "SchemaError",
  );
});

it("formats paths and keeps the validator's issues", async () => {
  const issues = [
    { path: ["items", { key: 1 }, "name"], message: "required" },
    { message: "invalid" },
  ];
  const validate = vi.fn(() => ({ issues }));
  const options = { libraryOptions: { strict: true } };
  for (const result of [
    Schema.parse(standard(validate), null, options),
    await Schema.parseAsync(standard(validate), null, options),
  ]) {
    const error = expectError(result, "SchemaError");
    expect(error.issues).toBe(issues);
    expect(error.message).toBe("items.1.name: required; invalid");
  }
  expect(validate).toHaveBeenNthCalledWith(1, null, options);
  expect(validate).toHaveBeenNthCalledWith(2, null, options);
});

it("keeps the issues Zod and Valibot report", () => {
  const input = { scores: [0, "invalid"] };
  const zod = z.object({ scores: z.array(z.number().min(1)) });
  expect(expectError(Schema.parse(zod, input)).issues).toStrictEqual(
    zod.safeParse(input).error!.issues,
  );
  const valibot = v.object({ scores: v.array(v.number()) });
  expect(expectError(Schema.parse(valibot, input)).issues).toStrictEqual(
    v.safeParse(valibot, input).issues,
  );
});

it("fails when parse gets an asynchronous schema, and parseAsync awaits it", async () => {
  const schema = z.string().refine(async (value) => value.length > 2);
  expect(expectError(Schema.parse(schema, "abcd")).message).toContain("parseAsync");
  expect(await expectOk(Schema.parseAsync(schema, "abcd"))).toBe("abcd");
  await expectError(Schema.parseAsync(schema, "a"), "SchemaError");
});

it("leaves no unhandled rejection behind", async () => {
  const schema = standard(async () => {
    await Promise.resolve();
    throw new Error("late");
  });
  expectError(Schema.parse(schema, 1), "SchemaError");
  await new Promise<void>((resolve) => setImmediate(resolve));
});

it("keeps what a validator throws as the cause", async () => {
  const bug = new Error("bug");
  const throwing = standard(() => {
    throw bug;
  });
  expect(expectError(Schema.parse(throwing, 1), "SchemaError").cause).toBe(bug);
  expect((await expectError(Schema.parseAsync(throwing, 1), "SchemaError")).cause).toBe(bug);
  expect(
    (
      await expectError(
        Schema.parseAsync(
          standard(async () => {
            throw bug;
          }),
          1,
        ),
        "SchemaError",
      )
    ).cause,
  ).toBe(bug);
});
