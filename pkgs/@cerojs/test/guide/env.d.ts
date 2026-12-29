/** In an app, `wrangler types` writes it. */
type D1Database = Awaited<ReturnType<import("miniflare").Miniflare["getD1Database"]>>;

/** The part of it that the guide uses. */
declare module "cloudflare:workers" {
  export type WorkflowEvent<Payload> = { readonly payload: Payload };
  export type WorkflowStep = {
    do<T>(name: string, work: () => Promise<T>): Promise<T>;
    sleep(
      name: string,
      duration: `${number} ${"second" | "minute" | "hour" | "day"}${"s" | ""}`,
    ): Promise<void>;
  };
  export abstract class WorkflowEntrypoint {}
  export abstract class DurableObject {
    protected ctx: {
      storage: { kv: { get(key: string): unknown; put(key: string, value: unknown): void } };
    };
  }
}
