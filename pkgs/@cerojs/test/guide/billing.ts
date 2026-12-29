import { Result, TaggedError, type TaggedUnion } from "cerojs";
import { DurableObject } from "cloudflare:workers";
import { invoice, Plan } from "./plan.ts";

export class NoPlan extends TaggedError("NoPlan") {}

export class Billing extends DurableObject {
  get plan() {
    return Plan.from(this.ctx.storage.kv.get("plan"));
  }

  charge(data: TaggedUnion.Data<typeof Plan>) {
    return Plan.from(data).match({
      Ok: (plan) => {
        this.ctx.storage.kv.put("plan", plan);
        return invoice(plan);
      },
      UnknownVariant: (e) => e.message,
    });
  }

  current() {
    const plan = this.plan.map((plan) => ({ ...plan })).mapError(() => NoPlan.make());
    return Result.serialize(plan);
  }

  lastInvoice() {
    return this.plan.match({ Ok: invoice, UnknownVariant: () => "Nothing yet" });
  }
}

type Stub = { current(): Promise<ReturnType<Billing["current"]>> };

export const currentPlan = async (billing: Stub) =>
  Result.deserialize(await billing.current(), [NoPlan]).flatMap(Plan.from);
