import { expect } from "vite-plus/test";
import type { Result } from "cerojs";

type Outcome = Result<any, any>;

export function assertOk<R extends Outcome>(
  result: R,
  expected?: Result.InferValue<R>,
): asserts result is R & { readonly ok: true } {
  if (!result.ok) throw new Error("Expected Ok, received Error", { cause: result.error });
  if (arguments.length > 1) expect(result.value).toStrictEqual(expected);
}

export function assertError<R extends Outcome>(
  result: R,
  expected?: Result.InferError<R>,
): asserts result is R & { readonly ok: false } {
  if (result.ok) throw new Error("Expected Error, received Ok");
  if (arguments.length > 1) expect(result.error).toStrictEqual(expected);
}
