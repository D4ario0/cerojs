import { WorkflowEntrypoint, type WorkflowEvent, type WorkflowStep } from "cloudflare:workers";
import { label, Payment } from "./payments.ts";

type Transfer = { bank: string; clearsIn: `${number} days` };

export class Checkout extends WorkflowEntrypoint {
  async run(event: WorkflowEvent<Transfer>, step: WorkflowStep) {
    const { bank, clearsIn } = event.payload;
    const saved = await step.do("pay", async () => ({ ...Payment.Transfer({ bank }) }));

    await step.sleep("wait for the bank", clearsIn); // "2 days"

    return Payment.from(saved).match({
      Ok: (payment) => `Paid with ${label(payment)}`,
      UnknownVariant: (e) => e.message,
    });
  }
}
