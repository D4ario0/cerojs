import { expectOk } from "cerojs/testing";
import { afterEach, expect, it, vi } from "vite-plus/test";
import { HttpMailer } from "./mailer.ts";

afterEach(() => void vi.unstubAllGlobals());

it("sends the same key for the same order, whatever is in its id", async () => {
  const keys: (string | null)[] = [];
  vi.stubGlobal("fetch", async (input: RequestInfo | URL, init?: RequestInit) => {
    keys.push(new Request(input, init).headers.get("idempotency-key"));
    return new Response();
  });
  const mailer = HttpMailer.make({ url: "https://mail.test/send" });
  for (const id of ["pedido-ñ-日本", "pedido-ñ-日本", "o-2"])
    await expectOk(mailer.sendReceipt({ id, email: "ada@example.com", cents: 1250 }));
  expect(keys[0]).toMatch(/^[0-9a-f]{64}$/);
  expect(keys[1]).toBe(keys[0]);
  expect(keys[2]).not.toBe(keys[0]);
});
